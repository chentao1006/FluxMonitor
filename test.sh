#!/bin/bash
set -e
set -o pipefail

# This script builds the Flux Monitor app, installs it to /Applications,
# and launches it for testing.

APP_NAME="Flux Monitor"
PROJECT_DIR="$(pwd)"
BUILD_DIR="${PROJECT_DIR}/launcher/build"
APP_DIR="${BUILD_DIR}/Release/${APP_NAME}.app"
DEST_DIR="/Applications/${APP_NAME}.app"
CONFIG_FILE="${HOME}/Library/Application Support/com.ct106.flux-monitor/config.json"

is_flux_backend_pid() {
    local pid="$1"
    local command
    local cwd

    command=$(ps -p "$pid" -o command= 2>/dev/null || true)
    cwd=$(lsof -nP -a -p "$pid" -d cwd -F n 2>/dev/null | sed -n 's/^n//p' | head -n 1)
    [[ "$command" == *"/${APP_NAME}.app/Contents/Resources/server.js"* ]] ||
        [[ "$cwd" == *"/${APP_NAME}.app/Contents/Resources" ]]
}

terminate_pid() {
    local pid="$1"
    local label="$2"

    if [ -z "$pid" ] || [ "$pid" -le 100 ] 2>/dev/null; then
        return
    fi

    kill "$pid" 2>/dev/null || true
    sleep 0.5
    if kill -0 "$pid" 2>/dev/null; then
        echo "⚠️ ${label} PID ${pid} is still alive, force killing..."
        kill -9 "$pid" 2>/dev/null || true
    fi
}

wait_for_exit() {
    local pattern="$1"
    local label="$2"
    local timeout="${3:-10}"

    for ((i = 0; i < timeout; i++)); do
        if ! pgrep -f "$pattern" >/dev/null 2>&1; then
            return 0
        fi
        sleep 1
    done

    echo "⚠️ ${label} did not exit after ${timeout}s, force killing..."
    while IFS= read -r pid; do
        [ -n "$pid" ] || continue
        terminate_pid "$pid" "$label"
    done < <(pgrep -f "$pattern" || true)
}

stop_existing_app() {
    echo "🛑 2. Stopping any existing process of ${APP_NAME}..."

    # Ask the app to quit first so it can terminate its bundled node process.
    if pgrep -x "${APP_NAME}" >/dev/null 2>&1; then
        osascript -e "tell application \"${APP_NAME}\" to quit" >/dev/null 2>&1 || true
        wait_for_exit "/${APP_NAME}\\.app/Contents/MacOS/${APP_NAME}$" "${APP_NAME}"
    fi

    # Fall back to process-name based termination if Launch Services did not quit it.
    if pgrep -x "${APP_NAME}" >/dev/null 2>&1; then
        pkill -x "${APP_NAME}" || true
        for i in {1..5}; do
            if ! pgrep -x "${APP_NAME}" >/dev/null 2>&1; then
                break
            fi
            sleep 1
        done
        pkill -9 -x "${APP_NAME}" || true
    fi

    # Also explicitly kill any orphan backend processes that might still be running.
    # We search for any 'node' process that is running our specific 'server.js' from the app bundle.
    echo "🧹 Cleaning up orphan backend processes..."
    while IFS= read -r PID; do
        [ -n "$PID" ] || continue
        terminate_pid "$PID" "Bundled backend"
    done < <(pgrep -f "node.*/${APP_NAME}\\.app/Contents/Resources/server.js" || true)
    wait_for_exit "node.*/${APP_NAME}\\.app/Contents/Resources/server.js" "Bundled backend"

    # Also try to kill the process by reading the actual configured port from the config.json
    if [ -f "$CONFIG_FILE" ]; then
        PORT=$(grep -Eo '"port"\s*:\s*[0-9]+' "$CONFIG_FILE" | awk -F':' '{print $2}' | tr -d ' ,' || true)
        if [ -n "$PORT" ] && [ "$PORT" -gt 0 ] 2>/dev/null; then
            echo "🚿 Clearing connections on port ${PORT} as specified in config..."
            PIDS=$(lsof -nP -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null || true)
            for PID in $PIDS; do
                if is_flux_backend_pid "$PID"; then
                    terminate_pid "$PID" "Port ${PORT} backend"
                else
                    COMMAND=$(ps -p "$PID" -o command= 2>/dev/null || true)
                    echo "⚠️ Skipping PID ${PID} on port ${PORT}; it is not the Flux Monitor backend: ${COMMAND}"
                fi
            done
        fi
    fi
}

# bundle.sh --no-sign intentionally skips distribution packaging and its final
# signature. Xcode has already exported the app with the Developer ID profile,
# but the subsequently injected dashboard resources invalidate that signature.
# Re-seal the local test bundle without notarizing or producing release assets.
sign_local_test_app() (
    set -e
    local app="$1"
    local entitlements team identities identity library
    entitlements=$(mktemp /tmp/flux-monitor-test-entitlements.XXXXXXXX)
    trap 'rm -f "$entitlements"' EXIT

    # Use the exported entitlements, not just the source .entitlements file:
    # the export includes the Production iCloud container environment,
    # application identifier, Team ID and hardened-runtime entitlements.
    /usr/bin/codesign -d --entitlements :- "$app" > "$entitlements"
    /usr/bin/plutil -lint "$entitlements"
    team=$(/usr/libexec/PlistBuddy -c 'Print :com.apple.developer.team-identifier' "$entitlements")
    if [ -z "$team" ]; then
        echo "❌ Cannot determine the exported app's signing team." >&2
        exit 1
    fi
    identities=$(/usr/bin/security find-identity -v -p codesigning)
    identity=$(printf '%s\n' "$identities" | awk -v team="$team" '
        /Developer ID Application:/ && index($0, "(" team ")") { print $2; exit }
    ')
    if [ -z "$identity" ]; then
        echo "❌ No Developer ID Application signing identity matches the exported team ($team)." >&2
        exit 1
    fi

    # The exported Sparkle framework is unchanged by backend injection.
    # Verify it rather than re-signing away any helper-specific entitlements.
    if [ -d "$app/Contents/Frameworks/Sparkle.framework" ]; then
        /usr/bin/codesign --verify --deep --strict "$app/Contents/Frameworks/Sparkle.framework"
    fi

    # The backend includes native Node modules. Sign only actual native Mach-O
    # leaves before signing the containing app; ordinary scripts remain data.
    while IFS= read -r -d '' library; do
        if /usr/bin/file -b "$library" | grep -q 'Mach-O'; then
            echo "🔏 Signing native backend component: ${library##*/}"
            /usr/bin/codesign --force --options runtime --timestamp=none --sign "$identity" "$library"
            /usr/bin/codesign --verify --strict "$library"
        fi
    done < <(/usr/bin/find "$app/Contents/Resources/node_modules" -type f \
        \( -name '*.node' -o -name '*.dylib' -o -perm -111 \) -print0)

    /usr/bin/codesign --force --options runtime --timestamp=none \
        --entitlements "$entitlements" --sign "$identity" "$app"
    /usr/bin/codesign --verify --deep --strict --verbose=2 "$app"
    # Re-read the embedded entitlements to fail closed if signing lost a key.
    local actual
    actual=$(mktemp /tmp/flux-monitor-test-actual.XXXXXXXX)
    trap 'rm -f "$entitlements" "$actual"' EXIT
    /usr/bin/codesign -d --entitlements :- "$app" > "$actual"
    /usr/bin/plutil -convert xml1 "$entitlements"
    /usr/bin/plutil -convert xml1 "$actual"
    if ! cmp -s "$entitlements" "$actual"; then
        echo "❌ Local signing did not preserve the exported entitlements." >&2
        exit 1
    fi
)

# Check for flags
SKIP_BUILD=false
if [[ "$*" == *"--fast"* ]] || [[ "$*" == *"-f"* ]]; then
    SKIP_BUILD=true
fi

if [ "$SKIP_BUILD" = false ]; then
    echo "📦 1. Building the app using bundle.sh (without distribution packaging)..."
    chmod +x ./launcher/bundle.sh
    ./launcher/bundle.sh --no-sign --no-timestamp
else
    echo "⏩ Skipping build step (--fast)..."
fi

if [ ! -d "$APP_DIR" ]; then
    echo "❌ Error: Could not find built app at $APP_DIR"
    exit 1
fi

echo "🔏 Validating and signing the local test bundle before installation..."
sign_local_test_app "$APP_DIR"

# Stage and verify the copy before stopping the currently installed application.
# Do not clear quarantine or recursively change modes on a signed app.
STAGE_DIR=$(mktemp -d "/Applications/.flux-monitor-test.XXXXXXXX")
STAGED_APP="$STAGE_DIR/$APP_NAME.app"
BACKUP_APP="$STAGE_DIR/previous.app"
INSTALL_COMMITTED=false
cleanup_install_stage() {
    local result=$?
    trap - EXIT
    # Never remove the previous app while an interrupted install is uncommitted.
    if [ "$INSTALL_COMMITTED" = false ] && [ -d "$BACKUP_APP" ]; then
        if [ -d "$DEST_DIR" ] && ! mv "$DEST_DIR" "$STAGE_DIR/interrupted.app"; then
            echo "⚠️ Previous app retained at $BACKUP_APP" >&2
            exit "$result"
        fi
        if ! mv "$BACKUP_APP" "$DEST_DIR"; then
            echo "⚠️ Previous app retained at $BACKUP_APP" >&2
            exit "$result"
        fi
    fi
    rm -rf "$STAGE_DIR"
    exit "$result"
}
trap cleanup_install_stage EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
/usr/bin/ditto "$APP_DIR" "$STAGED_APP"
/usr/bin/codesign --verify --deep --strict "$STAGED_APP"
stop_existing_app

echo "🚚 3. Installing verified $APP_NAME.app..."
if [ -d "$DEST_DIR" ]; then
    mv "$DEST_DIR" "$BACKUP_APP"
fi
if ! mv "$STAGED_APP" "$DEST_DIR" || ! /usr/bin/codesign --verify --deep --strict --verbose=2 "$DEST_DIR"; then
    echo "❌ Installation failed verification; restoring the previous app." >&2
    if [ -d "$DEST_DIR" ]; then
        mv "$DEST_DIR" "$STAGE_DIR/failed.app"
    fi
    # The EXIT trap restores the previous bundle, or retains it if restoration
    # itself fails (rather than deleting the last working copy).
    exit 1
fi
INSTALL_COMMITTED=true
echo "✅ Installed app signature verified."

echo "🚀 5. Launching the app..."
# Launch the exact app bundle we just copied, even if another copy exists in /Applications.
open -n "${DEST_DIR}"

echo "✨ Test cycle complete!"
