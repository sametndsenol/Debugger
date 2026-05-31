// Drop into your debug target. analytics-test does not require this file —
// it's a place to centralize debug-mode toggles so they stay out of release.
//
// Wire AnalyticsTestDebug.boot() from your AppDelegate / @main App.init().

#if DEBUG
import Foundation
import os.log

enum AnalyticsTestDebug {
    static let log = Logger(subsystem: "analytics-test", category: "debug")

    /// Called once at launch. Disable certificate pinning here if your SDKs
    /// support a debug override.
    static func boot() {
        log.notice("analytics-test debug mode enabled")
        // Example: FirebaseConfig.disablePinning()
        // Example: Adjust.setEnvironment(ADJEnvironmentSandbox)
    }

    /// Called from the analytics-test://debug?proxyHost=...&proxyPort=... deep link.
    /// iOS cannot programmatically set the Wi-Fi proxy, so this only stores
    /// the hint for the user's reference and surfaces a toast/alert.
    static func applyProxyHint(host: String, port: Int) {
        log.notice("proxy hint received host=\(host, privacy: .public) port=\(port, privacy: .public)")
        UserDefaults.standard.set(host, forKey: "analytics_test_proxy_host")
        UserDefaults.standard.set(port, forKey: "analytics_test_proxy_port")
        UserDefaults.standard.set(true, forKey: "analytics_test_debug_enabled")
    }
}
#endif
