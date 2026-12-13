//
//  AppDelegate.swift
//  MacroMesh
//
//  Created for Phase 2A by Peter 🧠
//
import UIKit
import UserNotifications

class AppDelegate: UIResponder, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        PreparedAccountExport.removeAll()
        AppErrorReporter.shared.start()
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
