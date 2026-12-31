import SwiftUI

/// Optional system components the dashboard can use. Each one is installed (or declined) here.
struct ComponentsView: View {
    @StateObject var i18n = I18N.shared

    var body: some View {
        if #available(macOS 13.0, *) {
            Form { sections }
                .formStyle(.grouped)
        } else {
            List { sections }
                .listStyle(.inset)
        }
    }

    private var sections: some View {
        Section {
            FirewallComponentRow()
        } header: {
            Text(i18n.t("firewall"))
        } footer: {
            Text(i18n.t("firewall_desc"))
                .font(.caption)
                .foregroundColor(.secondary)
        }
    }
}

struct FirewallSetupView: View {
    @ObservedObject private var i18n = I18N.shared
    @State private var ready = false
    @State private var busy = false
    @State private var failure: String?
    /// Mirrors `features.firewall == false` in config.json, the switch the dashboard also edits,
    /// so turning the module off or on in either place is reflected in the other.
    @State private var declined = !ConfigManager.shared.isFeatureEnabled("firewall")
    /// The first-run screen hides the section entirely once declined; Settings keeps a way back.
    var hidesWhenDeclined = false

    var body: some View {
        Group {
            if declined {
                if !hidesWhenDeclined { declinedRow }
            } else {
                setupControls
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            declined = !ConfigManager.shared.isFeatureEnabled("firewall")
        }
    }

    private var declinedRow: some View {
        HStack {
            Text(i18n.t("firewall_off")).foregroundColor(.secondary)
            Spacer()
            Button(i18n.t("firewall_turn_on")) {
                declined = false
                ConfigManager.shared.setFeature("firewall", enabled: true)
            }
        }
    }

    private var setupControls: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Button {
                    busy = true
                    failure = nil
                    Task {
                        failure = await Task.detached { FirewallComponent.install() }.value
                        ready = failure == nil
                        busy = false
                        if ready {
                            declined = false
                            ConfigManager.shared.setFeature("firewall", enabled: true)
                        }
                    }
                } label: {
                    if busy {
                        ProgressView().controlSize(.small)
                    } else {
                        Text(i18n.t(ready ? "firewall_ready" : "firewall_enable"))
                    }
                }
                .disabled(ready || busy)
                if !ready && !busy {
                    Button(i18n.t("firewall_decline")) {
                        declined = true
                        failure = nil
                        ConfigManager.shared.setFeature("firewall", enabled: false)
                    }
                    .buttonStyle(.link)
                }
            }
            if let failure {
                Text(i18n.t("firewall_retry") + failure).font(.caption).foregroundColor(.secondary)
            }
        }
        .task {
            let installed = await Task.detached { FirewallComponent.isReady() }.value
            if !busy { ready = installed }
        }
    }
}

/// Installs and inspects the PF helper shipped in Resources/pf.
enum FirewallComponent {
    nonisolated static let helper = "/Library/PrivilegedHelperTools/com.ct106.flux-monitor-pf"

    nonisolated static func isReady() -> Bool {
        FileManager.default.isExecutableFile(atPath: helper)
            && FileManager.default.isExecutableFile(atPath: helper + "-log")
            && run("/bin/launchctl", ["print", "system/com.ct106.flux-monitor-pf-log"])
            && run("/usr/bin/sudo", ["-n", "-l", helper])
            && run("/bin/launchctl", ["print", "system/com.ct106.flux-monitor-pf"])
    }

    nonisolated static func install() -> String? {
        if let error = setup(["install", "--user", NSUserName()]) { return error }
        return isReady() ? nil : ""
    }

    /// Removes the helper, its sudo rule, the LaunchDaemon and the PF anchor rules.
    /// The saved policy in /var/db is kept, so reinstalling restores it.
    nonisolated static func uninstall() -> String? {
        setup(["uninstall"])
    }

    /// Runs bundled pf/setup.sh as root through the standard macOS administrator prompt.
    nonisolated private static func setup(_ arguments: [String]) -> String? {
        guard let script = Bundle.main.url(forResource: "setup", withExtension: "sh", subdirectory: "pf") else {
            return ""
        }
        let command = """
        on run argv
            set cmd to quoted form of (item 1 of argv)
            repeat with arg in items 2 thru -1 of argv
                set cmd to cmd & " " & quoted form of (arg as text)
            end repeat
            do shell script cmd with administrator privileges
        end run
        """
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        process.arguments = ["-e", command, "--", script.path] + arguments
        process.standardOutput = FileHandle.nullDevice
        let errors = Pipe()
        process.standardError = errors
        do {
            try process.run()
            let data = errors.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            return process.terminationStatus == 0 ? nil : "\n" + String(decoding: data.suffix(1024), as: UTF8.self)
        } catch {
            return "\n" + error.localizedDescription
        }
    }

    nonisolated private static func run(_ executable: String, _ arguments: [String]) -> Bool {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        do {
            try process.run()
            process.waitUntilExit()
            return process.terminationStatus == 0
        } catch {
            return false
        }
    }
}

/// Components tab row: a switch for the dashboard module plus install / uninstall of the helper.
/// The switch is `features.firewall` in config.json, shared with the dashboard's own module toggle.
struct FirewallComponentRow: View {
    @ObservedObject private var i18n = I18N.shared
    @State private var enabled = ConfigManager.shared.isFeatureEnabled("firewall")
    @State private var installed = false
    @State private var ready = false
    @State private var revision = 0
    @State private var busy = false
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(i18n.t("firewall_manage"))
                    Text(i18n.t(ready ? "firewall_installed" : (installed ? "firewall_incomplete" : "firewall_not_installed")))
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
                Spacer()
                if busy { ProgressView().controlSize(.small) }
                if !ready {
                    Button(i18n.t(installed ? "firewall_repair" : "firewall_install")) {
                        run { FirewallComponent.install() }
                    }.disabled(busy)
                }
            }
            Toggle(i18n.t("firewall_dashboard"), isOn: Binding(get: { enabled }, set: setFeature))
                .toggleStyle(.switch)
                .disabled(busy)
            if installed && !enabled {
                Text(i18n.t("firewall_rules_kept")).font(.caption).foregroundColor(.secondary)
            }
            if let failure {
                Text(i18n.t("firewall_retry") + failure).font(.caption).foregroundColor(.secondary)
            }
            if installed {
                Button(i18n.t("firewall_uninstall"), role: .destructive) {
                    run { FirewallComponent.uninstall() }
                }
                .disabled(busy)
            }
        }
        .task { await refresh() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            if !busy { Task { await refresh() } }
        }
    }

    private func setFeature(_ on: Bool) {
        enabled = on
        ConfigManager.shared.setFeature("firewall", enabled: on)
    }

    private func run(_ work: @escaping @Sendable () -> String?) {
        busy = true
        failure = nil
        Task {
            failure = await Task.detached(operation: work).value
            await refresh()
            busy = false
        }
    }

    private func refresh() async {
        revision += 1
        let current = revision
        let result = await Task.detached {
            let helper = FirewallComponent.helper
            let present = [helper, helper + "-log", "/Library/LaunchDaemons/com.ct106.flux-monitor-pf.plist",
                           "/Library/LaunchDaemons/com.ct106.flux-monitor-pf-log.plist"]
                .contains { FileManager.default.fileExists(atPath: $0) }
            return (present, FirewallComponent.isReady())
        }.value
        guard current == revision else { return }
        (installed, ready) = result
        enabled = ConfigManager.shared.isFeatureEnabled("firewall")
    }
}
