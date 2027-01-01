import Cocoa
import Security
import SwiftUI
import Sparkle
import Combine

class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
        return !UserDefaults.standard.bool(forKey: "silentStart")
    }
    
    var statusItem: NSStatusItem?
    static var shared: AppDelegate?
    var cancellables = Set<AnyCancellable>()
    private var dailyAnalyticsTimer: DispatchSourceTimer?
    
    var settingsWindow: NSWindow?
    var logsWindow: NSWindow?
    
    // Sparkle updater
    var updaterController: SPUStandardUpdaterController?

    func applicationDidFinishLaunching(_ notification: Notification) {
        AppDelegate.shared = self
        
        AptabaseTracker.shared.tryInitializeFromBundle()
        AptabaseTracker.shared.trackEvent("launcher_started")
        scheduleNextDailyAnalyticsEvent()
        
        // Handle SIGTERM/SIGINT for clean cleanup when killed from terminal/scripts
        let signals = [SIGTERM, SIGINT]
        for sig in signals {
            let signalSource = DispatchSource.makeSignalSource(signal: sig, queue: .main)
            signalSource.setEventHandler {
                print("Received signal \(sig), terminating...")
                NSApp.terminate(nil)
            }
            signalSource.resume()
            signal(sig, SIG_IGN) // Ignore default to allow our handler to run
        }
        
        // Single instance check: if another instance is running, tell it to show UI and exit.
        let bundleID = Bundle.main.bundleIdentifier!
        let runningApps = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
        if runningApps.count > 1 {
            // Find another instance
            for app in runningApps {
                if app != NSRunningApplication.current {
                    // Tell the other instance to show its UI
                    DistributedNotificationCenter.default().postNotificationName(
                        NSNotification.Name("\(bundleID).ShowUI"),
                        object: nil,
                        userInfo: nil,
                        deliverImmediately: true
                    )
                    // Activate it
                    app.activate(options: [.activateIgnoringOtherApps])
                    // Exit this instance immediately to avoid port conflict
                    exit(0)
                }
            }
        }
        
        // Register for the ShowUI notification from future instances
        DistributedNotificationCenter.default().addObserver(
            forName: NSNotification.Name("\(bundleID).ShowUI"),
            object: nil,
            queue: .main
        ) { [weak self] _ in
            ProcessManager.shared.appendLog("Received activation request from another instance.\n")
            // Crucial: Switch to regular policy to ensure the window and dock icon appear
            NSApp.setActivationPolicy(.regular)
            self?.showSettings()
            NSApp.activate(ignoringOtherApps: true)
            // Re-ensure menu bar icon exists if it was somehow lost
            if self?.statusItem == nil {
                self?.setupMenuBar()
            }
        }

        setupMainMenu()
        
        // Register defaults
        UserDefaults.standard.register(defaults: [
            "autoStartService": true,
            "silentStart": false,
            "port": 4210,
            "appLanguage": Language.system.rawValue,
            "SUEnableAutomaticChecks": true
        ])
        
        // Initialize Sparkle
        updaterController = SPUStandardUpdaterController(startingUpdater: true, updaterDelegate: nil, userDriverDelegate: nil)
        
        // Setup menu bar with a slight delay to ensure the system menu bar is ready, 
        // especially during auto-start at login.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.setupMenuBar()
        }
        
        
        let appSupportDir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent(bundleID, isDirectory: true)
        let configFileUrl = appSupportDir.appendingPathComponent("config.json")
        let isFirstRun = !FileManager.default.fileExists(atPath: configFileUrl.path)
        
        let (u, p, _) = ConfigManager.shared.loadConfig()
        let hasCredentials = !(u?.isEmpty ?? true) && !(p?.isEmpty ?? true)
        let needsSetup = !ConfigManager.shared.configExists() || !hasCredentials
        let isNodeAvailable = ProcessManager.shared.findNodePath() != nil
        let silentStart = UserDefaults.standard.bool(forKey: "silentStart")

        // Pick up an InstaTunnel API key set on another Mac before the tunnel starts
        ICloudAPIKeySync.shared.start()

        if !isFirstRun && UserDefaults.standard.bool(forKey: "autoStartService") && hasCredentials {
            ProcessManager.shared.start()
            
            // Warm up iCloud and show initial status as offline if enabled
            if UserDefaults.standard.bool(forKey: "icloudSyncEnabled") {
                ICloudManager.shared.syncServer(url: nil, isOffline: true)
            }
            
            // Auto-start tunnel if enabled
            if UserDefaults.standard.bool(forKey: "autoStartTunnel") {
                let port = UserDefaults.standard.integer(forKey: "port") != 0 ? UserDefaults.standard.integer(forKey: "port") : 4210
                
                // Delay to allow service to bind if it's already installed
                // Waiting 5 seconds as requested to ensure local service is up
                DispatchQueue.main.asyncAfter(deadline: .now() + 5.0) {
                    TunnelManager.shared.start(port: port)
                }
            }
        }
        
        // Observe service status to trigger one-time iOS guide after service starts
        ProcessManager.shared.$isRunning
            .receive(on: RunLoop.main)
            .filter { $0 == true }
            .first() // Only trigger once per session
            .sink { [weak self] _ in
                let appGuideShown = UserDefaults.standard.bool(forKey: "appGuideShown")
                if !appGuideShown {
                    self?.showSettings()
                    // Delay slightly to ensure MainView is ready
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
                        NotificationCenter.default.post(name: NSNotification.Name("ShowAppGuide"), object: nil)
                        UserDefaults.standard.set(true, forKey: "appGuideShown")
                    }
                }
            }
            .store(in: &cancellables)

        // Show window if Node.js is missing OR setup is needed OR silent start is disabled
        if !isNodeAvailable || needsSetup || !silentStart {
            showSettings()
        }
        
        // Observe language changes
        I18N.shared.$language
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.setupMainMenu()
                self?.updateMenu()
                self?.settingsWindow?.title = I18N.shared.t("app_title")
            }
            .store(in: &cancellables)
        
        // Ensure first run alert is shown if needed
        checkFirstRun()
    }

    /// Tracks a daily heartbeat independently from the optional web analytics setting.
    /// A one-shot timer is rescheduled after each fire so daylight-saving changes are
    /// accounted for when finding the next local midnight.
    private func scheduleNextDailyAnalyticsEvent() {
        dailyAnalyticsTimer?.cancel()

        var midnight = DateComponents()
        midnight.hour = 0
        midnight.minute = 0
        midnight.second = 0

        guard let nextMidnight = Calendar.current.nextDate(
            after: Date(),
            matching: midnight,
            matchingPolicy: .nextTime
        ) else {
            return
        }

        let timer = DispatchSource.makeTimerSource(queue: .main)
        let delay = max(0, nextMidnight.timeIntervalSinceNow)
        timer.schedule(deadline: .now() + delay)
        timer.setEventHandler { [weak self] in
            AptabaseTracker.shared.trackEvent("daily_midnight")
            self?.scheduleNextDailyAnalyticsEvent()
        }
        dailyAnalyticsTimer = timer
        timer.resume()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        NSApp.setActivationPolicy(.regular)
        if !flag {
            showSettings()
        }
        NSApp.activate(ignoringOtherApps: true)
        return true
    }
    
    private func checkFirstRun() {
        let (configUser, configPass, _) = ConfigManager.shared.loadConfig()
        let userDefaultsUser = UserDefaults.standard.string(forKey: "username") ?? ""
        let userDefaultsPass = UserDefaults.standard.string(forKey: "password") ?? ""
        
        let needsSetup = !ConfigManager.shared.configExists() || 
                         (configUser?.isEmpty ?? true) || 
                         (configPass?.isEmpty ?? true)
        
        if needsSetup && (userDefaultsUser.isEmpty || userDefaultsPass.isEmpty) {
            showSettings()
        }
    }

    func setupMenuBar() {
        if statusItem != nil {
            NSStatusBar.system.removeStatusItem(statusItem!)
        }
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        
        ProcessManager.shared.$isRunning
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.updateIcon()
                self?.updateMenu()
            }
            .store(in: &cancellables)
    }
    
    func updateIcon() {
        if let button = statusItem?.button {
            let isRunning = ProcessManager.shared.isRunning
            let i18n = I18N.shared
            
            if let baseImage = NSImage(named: "StatusBarIcon") {
                baseImage.isTemplate = true
                
                if isRunning {
                    button.image = baseImage
                } else {
                    // Apply transparency (dimmed effect) when stopped
                    let size = baseImage.size
                    let transparentImage = NSImage(size: size, flipped: false) { rect in
                        baseImage.draw(in: rect, from: NSRect(origin: .zero, size: size), operation: .sourceOver, fraction: 0.5)
                        return true
                    }
                    transparentImage.isTemplate = true
                    button.image = transparentImage
                }
            }
            button.toolTip = i18n.t("app_title")
        }
    }

    func updateMenu() {
        updateIcon()
        let menu = NSMenu()
        menu.autoenablesItems = false
        let i18n = I18N.shared
        
        let isRunning = ProcessManager.shared.isRunning
        let statusTitle = "\(i18n.t("status")): \(isRunning ? i18n.t("running") : i18n.t("stopped"))"
        let statusMenuItem = NSMenuItem(title: statusTitle, action: nil, keyEquivalent: "")
        statusMenuItem.isEnabled = false
        menu.addItem(statusMenuItem)
        
        let toggleTitle = isRunning ? i18n.t("stop") : i18n.t("start")
        let toggleItem = NSMenuItem(title: toggleTitle, action: #selector(toggleService), keyEquivalent: "s")
        toggleItem.target = self
        menu.addItem(toggleItem)
        
        menu.addItem(NSMenuItem.separator())
        
        let dashboardTitle = i18n.t("flux_monitor")
        let dashboardItem = NSMenuItem(title: dashboardTitle, action: #selector(openDashboard), keyEquivalent: "o")
        dashboardItem.target = self
        dashboardItem.isEnabled = isRunning
        menu.addItem(dashboardItem)

        let appStoreItem = NSMenuItem(title: i18n.t("view_on_app_store"), action: #selector(openAppStore), keyEquivalent: "")
        appStoreItem.target = self
        menu.addItem(appStoreItem)
        
        menu.addItem(NSMenuItem.separator())
        
        let settingsItem = NSMenuItem(title: i18n.t("settings_dots"), action: #selector(showSettings), keyEquivalent: ",")
        settingsItem.target = self
        menu.addItem(settingsItem)
        
        // Add Update item
        if let updaterController = updaterController {
            let updateItem = NSMenuItem(title: i18n.t("check_updates"), action: #selector(SPUStandardUpdaterController.checkForUpdates(_:)), keyEquivalent: "")
            updateItem.target = updaterController
            menu.addItem(updateItem)
        }
        
        menu.addItem(NSMenuItem.separator())
        
        menu.addItem(NSMenuItem(title: i18n.t("quit"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        
        statusItem?.menu = menu
    }

    @objc func toggleService() {
        if ProcessManager.shared.isRunning {
            AptabaseTracker.shared.trackEvent("service_stop_requested")
            ProcessManager.shared.stop()
        } else {
            AptabaseTracker.shared.trackEvent("service_start_requested")
            ProcessManager.shared.start()
        }
        updateMenu()
    }

    @objc func openDashboard() {
        AptabaseTracker.shared.trackEvent("dashboard_opened")
        let port = UserDefaults.standard.integer(forKey: "port") != 0 ? UserDefaults.standard.integer(forKey: "port") : 4210
        if let url = URL(string: "http://localhost:\(port)") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc func openAppStore() {
        AptabaseTracker.shared.trackEvent("remote_guide_opened")
        showSettings()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
            NotificationCenter.default.post(name: NSNotification.Name("ShowAppGuide"), object: nil)
        }
    }

    @objc func showSettings() {
        AptabaseTracker.shared.trackEvent("launcher_settings_opened")
        if settingsWindow == nil {
            let contentView = MainView()
            settingsWindow = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: 640, height: 640),
                styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                backing: .buffered, defer: false)
            settingsWindow?.center()
            settingsWindow?.setFrameAutosaveName("MainWindow")
            // macOS 12 does not derive the window's minimum size from SwiftUI content,
            // so overflowing tabs would cover the tab bar. Enforce it explicitly,
            // including for a smaller frame restored from autosave.
            let minContentSize = NSSize(width: 632, height: 620)
            settingsWindow?.contentMinSize = minContentSize
            if let window = settingsWindow {
                let current = window.contentRect(forFrameRect: window.frame).size
                if current.width < minContentSize.width || current.height < minContentSize.height {
                    window.setContentSize(NSSize(
                        width: max(current.width, minContentSize.width),
                        height: max(current.height, minContentSize.height)
                    ))
                }
            }
            settingsWindow?.contentView = NSHostingView(rootView: contentView)
            settingsWindow?.titlebarAppearsTransparent = true
            settingsWindow?.title = I18N.shared.t("app_title")
            settingsWindow?.isReleasedWhenClosed = false
            settingsWindow?.standardWindowButton(.miniaturizeButton)?.isHidden = false
            settingsWindow?.standardWindowButton(.closeButton)?.isHidden = false
            settingsWindow?.delegate = self
        }
        NSApp.setActivationPolicy(.regular)
        settingsWindow?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func windowWillClose(_ notification: Notification) {
        if let window = notification.object as? NSWindow, window == settingsWindow {
            NSApp.setActivationPolicy(.accessory)
        }
    }

    @objc func showLogs() {
        showSettings() // Combined into MainView tabs
    }
    
    private func setupMainMenu() {
        let mainMenu = NSMenu()
        let i18n = I18N.shared
        
        // Update process name (can affect Dock tooltip and menu bar name in some cases)
                
        // App Menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenuItem.submenu = appMenu
        appMenu.addItem(withTitle: i18n.t("about"), action: #selector(showSettings), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: i18n.t("quit"), action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        
        // Edit Menu (Required for Cmd+Z/X/C/V/A shortcuts in text fields)
        let editMenuItem = NSMenuItem(title: i18n.t("edit"), action: nil, keyEquivalent: "")
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: i18n.t("edit"))
        editMenuItem.submenu = editMenu
        editMenu.addItem(withTitle: i18n.t("undo"), action: Selector(("undo:")), keyEquivalent: "z")
        let redoItem = editMenu.addItem(withTitle: i18n.t("redo"), action: Selector(("redo:")), keyEquivalent: "z")
        redoItem.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: i18n.t("cut"), action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: i18n.t("copy"), action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: i18n.t("paste"), action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: i18n.t("select_all"), action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        
        NSApp.mainMenu = mainMenu
    }
}

// MARK: - Configuration Manager
class ConfigManager {
    static let shared = ConfigManager()
    
    private var bundleID: String { Bundle.main.bundleIdentifier! }
    
    private var appSupportDir: URL {
        let url = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
            .appendingPathComponent(bundleID, isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
    
    var configFileUrl: URL {
        appSupportDir.appendingPathComponent("config.json")
    }
    
    func configExists() -> Bool {
        FileManager.default.fileExists(atPath: configFileUrl.path)
    }
    
    func saveConfig(username: String, password: String, port: Int) {
        updateConfig { json in
            json["users"] = [["username": username, "password": password]]
            var deploy = json["deploy"] as? [String: Any] ?? [:]
            deploy["port"] = port
            json["deploy"] = deploy
        }
    }

    /// Returns the session signing secret from config.json. When it is missing or
    /// still a CHANGE_ME placeholder, a random one is generated and saved first.
    func ensureJWTSecret() -> String? {
        guard let data = try? Data(contentsOf: configFileUrl),
              var json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        if let secret = json["jwtSecret"] as? String,
           !secret.isEmpty, !secret.hasPrefix("CHANGE_ME") {
            return secret
        }
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return nil }
        let secret = bytes.map { String(format: "%02x", $0) }.joined()
        json["jwtSecret"] = secret
        do {
            let updated = try JSONSerialization.data(withJSONObject: json, options: .prettyPrinted)
            try updated.write(to: configFileUrl, options: .atomic)
            return secret
        } catch {
            return nil
        }
    }

    /// Same rule as the dashboard: a module is on unless config.json sets it to false.
    func isFeatureEnabled(_ name: String) -> Bool {
        guard let data = try? Data(contentsOf: configFileUrl),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let features = json["features"] as? [String: Any] else { return true }
        return features[name] as? Bool != false
    }

    func setFeature(_ name: String, enabled: Bool) {
        updateConfig { json in
            var features = json["features"] as? [String: Any] ?? [:]
            features[name] = enabled
            json["features"] = features
        }
    }

    /// Edits config.json in place so keys written by the dashboard (features, ai, jwtSecret, ...) survive.
    private func updateConfig(_ change: (inout [String: Any]) -> Void) {
        var json: [String: Any] = [:]
        if let data = try? Data(contentsOf: configFileUrl),
           let existing = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            json = existing
        }
        change(&json)
        if let data = try? JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted]) {
            try? data.write(to: configFileUrl, options: .atomic)
        }
    }
    
    func loadConfig() -> (username: String?, password: String?, port: Int?) {
        guard let data = try? Data(contentsOf: configFileUrl),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            return (nil, nil, nil)
        }
        
        var username: String?
        var password: String?
        var port: Int?
        
        if let users = json["users"] as? [[String: Any]], let first = users.first {
            username = first["username"] as? String
            password = first["password"] as? String
        }
        
        if let deploy = json["deploy"] as? [String: Any] {
            port = deploy["port"] as? Int
        }
        
        return (username, password, port)
    }
}
