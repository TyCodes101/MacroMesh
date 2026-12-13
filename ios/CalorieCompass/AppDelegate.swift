//
//  AppDelegate.swift
//  MacroMesh
//
//  Created for Phase 2A by Peter 🧠
//
import UIKit
import Sentry

enum CrashReporting {
    static func enabled(_ dsn: String?, consent: Bool) -> Bool {
        guard consent, let dsn, let url = URL(string: dsn), url.scheme == "https",
              url.host != nil, url.user != nil else { return false }
        return true
    }

    // Build a new event so arbitrary exception reasons, contexts and user fields cannot escape.
    static func scrub(_ event: Event) -> Event? {
        guard event.level == .fatal || event.level == .error else { return nil }
        let safe = Event(level: event.level)
        safe.message = SentryMessage(formatted: event.level == .fatal ? "Native crash" : "Native error")
        safe.releaseName = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String
        safe.dist = Bundle.main.infoDictionary?["CFBundleVersion"] as? String
        return safe
    }

    static func configure(consent: Bool) {
        let dsn = Bundle.main.object(forInfoDictionaryKey: "SENTRY_DSN_IOS") as? String
        guard enabled(dsn, consent: consent) else {
            if SentrySDK.isEnabled { SentrySDK.close() }
            return
        }
        SentrySDK.start { options in
            options.dsn = dsn
            options.sendDefaultPii = false
            options.attachScreenshot = false
            options.attachViewHierarchy = false
            options.enableAutoSessionTracking = false
            options.enableAutoBreadcrumbTracking = false
            options.enableNetworkTracking = false
            options.enableAppHangTracking = false
            options.tracesSampleRate = 0
            options.beforeBreadcrumb = { _ in nil }
            options.beforeSend = { event in
                guard UserDefaults.standard.bool(forKey: AppErrorReporter.preferenceKey) else { return nil }
                return scrub(event)
            }
        }
    }
}
import UserNotifications

class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        PreparedAccountExport.removeAll()
        AppErrorReporter.shared.start()
        CrashReporting.configure(consent: UserDefaults.standard.bool(forKey: AppErrorReporter.preferenceKey))
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        let identifier = notification.request.identifier
        return await MainActor.run {
            guard let slot = MealReminderScheduler.slot(for: identifier),
                  MealReminderScheduler.shared.canPresent(slot) else { return [] }
            return [.banner, .sound]
        }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier else { return }
        let identifier = response.notification.request.identifier
        await MainActor.run {
            if let slot = MealReminderScheduler.slot(for: identifier) {
                MealReminderScheduler.shared.open(slot)
            }
        }
    }
}
