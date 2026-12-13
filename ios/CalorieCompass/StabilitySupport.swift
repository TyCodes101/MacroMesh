// StabilitySupport.swift
// MacroMesh iOS — Phase 4D stabilization helpers
//
// Lightweight reliability and first-party usage events.

import Foundation
import MetricKit
import Network
import SwiftUI
import UIKit

enum UsageEvent: String, Codable {
    case firstOpen = "app_first_open", open = "app_open"
    case setupStarted = "onboarding_started", setupStep = "onboarding_step_completed"
    case setupCompleted = "onboarding_completed", setupSkipped = "onboarding_skipped"
    case consent = "ai_consent_answered", review = "meal_review_shown", mealSaved = "meal_saved"
    case saveFailed = "meal_save_failed", corrected = "meal_corrected"
    case reminderToggled = "reminder_toggled", reminderOpened = "reminder_opened"
    case appleSignIn = "signed_in_with_apple", accountDeleted = "account_deleted", guestDeleted = "guest_data_deleted"
    case reviewPrompt = "review_prompt_requested"
    case foodReported = "food_reported"
}

enum UsageProperty: Codable {
    case text(String), flag(Bool)

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let flag = try? container.decode(Bool.self) { self = .flag(flag) }
        else { self = .text(try container.decode(String.self)) }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .text(let value): try container.encode(value)
        case .flag(let value): try container.encode(value)
        }
    }
}

enum MealUsageSource: String {
    case chat, search, barcode, label, quickAdd = "quick_add", custom, repeatMeal = "repeat", restaurantMenu = "restaurant_menu"

    static func bucket(_ count: Int) -> String {
        switch count {
        case ...1: "1"
        case 2...3: "2-3"
        default: "4+"
        }
    }

    func properties(count: Int) -> [String: UsageProperty] {
        ["source": .text(rawValue), "itemCountBucket": .text(Self.bucket(count))]
    }

    static func correction(from original: [MealRequestItem], to updated: [MealRequestItem]) -> String? {
        if original.map(\.food_name) != updated.map(\.food_name) { return "food" }
        if zip(original, updated).contains(where: { left, right in left.quantity != right.quantity || left.unit != right.unit }) {
            return "portion"
        }
        if zip(original, updated).contains(where: { left, right in
            left.calories != right.calories || left.protein != right.protein || left.carbs != right.carbs || left.fat != right.fat
        }) { return "macro" }
        return nil
    }
}

struct UsageEventPayload: Codable {
    let name: UsageEvent
    let props: [String: UsageProperty]
    let occurredAt: Date
    let localDay: String?

    init(_ name: UsageEvent, props: [String: UsageProperty] = [:], now: Date = Date()) {
        self.name = name
        self.props = props
        occurredAt = now
        localDay = [.firstOpen, .open, .mealSaved].contains(name) ? DateParser.calendarDayString(from: now) : nil
    }
}

struct UsageEventBatch: Encodable {
    let installId: String
    let events: [UsageEventPayload]
    let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
    let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
    let platform = "ios"
}

struct UsageEventQueue: Codable {
    struct Entry: Codable {
        let id = UUID()
        let payload: UsageEventPayload
        var attempts = 0

        init(payload: UsageEventPayload) { self.payload = payload }

        // Queue IDs are local bookkeeping and never appear in network requests.
        private enum CodingKeys: String, CodingKey { case payload, attempts }
    }

    static let capacity = 200
    static let batchSize = 25
    private(set) var entries: [Entry] = []
    var batch: [Entry] { Array(entries.prefix(Self.batchSize)) }

    mutating func enqueue(_ payload: UsageEventPayload) {
        entries.append(Entry(payload: payload))
        if entries.count > Self.capacity { entries.removeFirst(entries.count - Self.capacity) }
    }

    mutating func beginBatch() -> [Entry] {
        entries.removeAll { $0.attempts >= 4 }
        let take = min(entries.count, Self.batchSize)
        for index in 0..<take { entries[index].attempts += 1 }
        return batch
    }

    mutating func acknowledge(_ batch: [Entry], success: Bool) {
        let finished = Set(batch.filter { success || $0.attempts >= 4 }.map(\.id))
        entries.removeAll { finished.contains($0.id) }
    }

    mutating func clear() { entries.removeAll() }
}

@MainActor
final class Telemetry {
    static let preferenceKey = "macroMesh.shareUsageStats"
    static let installKey = "macroMesh.telemetry.installId"
    static let openedKey = "macroMesh.telemetry.hasOpened"
    static let savedKey = "macroMesh.telemetry.hasSavedMeal"
    static let shared: Telemetry = {
        if let testDefaults = OnboardingSimulation.defaults { return Telemetry(defaults: testDefaults) }
        let file = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)
            .first?.appendingPathComponent("MacroMesh/usage-events.json")
        return Telemetry(defaults: .standard, file: file)
    }()

    private let defaults: UserDefaults
    private let file: URL?
    private let disk = DispatchQueue(label: "MacroMesh.usage-event-storage")
    private let send: (UsageEventBatch) async -> Bool
    private(set) var queue = UsageEventQueue()
    private var sending: Task<Void, Never>?
    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid
    private var activeOpenRecorded = false
    private var deletedThisSession = false

    init(defaults: UserDefaults, file: URL? = nil, send: @escaping (UsageEventBatch) async -> Bool = BackendService.sendUsageEvents) {
        self.defaults = defaults
        self.file = file
        self.send = send
        if enabled, let file, let data = try? Data(contentsOf: file),
           let stored = try? JSONDecoder().decode(UsageEventQueue.self, from: data) {
            queue = stored
        }
    }

    private var enabled: Bool {
        !deletedThisSession && (defaults.object(forKey: Self.preferenceKey) as? Bool ?? true) &&
            !ProcessInfo.processInfo.arguments.contains("--macromesh-ui-testing") &&
            (!ProcessInfo.processInfo.arguments.contains("--macromesh-onboarding-testing") || OnboardingSimulation.defaults != nil)
    }

    /// The install ID a deliberate "wrong food" report is sent with, even when usage stats are off.
    var reportInstallID: String { installID }

    private var installID: String {
        if let id = defaults.string(forKey: Self.installKey), UUID(uuidString: id) != nil { return id }
        let id = UUID().uuidString
        defaults.set(id, forKey: Self.installKey)
        return id
    }

    func setEnabled(_ enabled: Bool) {
        defaults.set(enabled, forKey: Self.preferenceKey)
        if !enabled { clearPending() }
    }

    func recordOpen(mode: String) {
        guard enabled, !activeOpenRecorded else { return }
        activeOpenRecorded = true
        let props = ["sessionMode": UsageProperty.text(mode)]
        if !defaults.bool(forKey: Self.openedKey) {
            record(.firstOpen, props)
            defaults.set(true, forKey: Self.openedKey)
        }
        record(.open, props)
        flush()
    }

    func record(_ name: UsageEvent, _ props: [String: UsageProperty] = [:]) {
        guard enabled else { return }
        _ = installID
        queue.enqueue(UsageEventPayload(name, props: props))
        persist()
    }

    func savedMeal(source: MealUsageSource, count: Int, edited: Bool) {
        guard enabled else { return }
        var props = source.properties(count: count)
        props["edited"] = .flag(edited)
        props["isFirstMeal"] = .flag(!defaults.bool(forKey: Self.savedKey))
        defaults.set(true, forKey: Self.savedKey)
        record(.mealSaved, props)
    }

    func background() {
        activeOpenRecorded = false
        guard enabled, !queue.batch.isEmpty, backgroundTask == .invalid else { return }
        backgroundTask = UIApplication.shared.beginBackgroundTask(withName: "Send usage events") { [weak self] in
            Task { @MainActor in self?.cancelSend() }
        }
        flush()
    }

    func dataDeleted(isGuest: Bool) {
        let previous = enabled ? defaults.string(forKey: Self.installKey) : nil
        deletedThisSession = true
        clearPending()
        for key in [Self.installKey, Self.openedKey, Self.savedKey] { defaults.removeObject(forKey: key) }
        if let previous {
            let batch = UsageEventBatch(installId: previous, events: [UsageEventPayload(isGuest ? .guestDeleted : .accountDeleted)])
            Task { _ = await send(batch) }
        }
    }

    func flush() {
        guard enabled, sending == nil, !queue.batch.isEmpty else { return }
        let id = installID
        sending = Task {
            while enabled, !queue.batch.isEmpty, !Task.isCancelled {
                let batch = queue.beginBatch()
                persist()
                if batch.isEmpty { break }
                let ok = await send(UsageEventBatch(installId: id, events: batch.map(\.payload)))
                guard !Task.isCancelled, enabled else { return }
                queue.acknowledge(batch, success: ok)
                persist()
                if !ok { break }
            }
            sending = nil
            endBackgroundTask()
        }
    }

    private func clearPending() {
        cancelSend()
        queue.clear()
        persist()
    }

    private func cancelSend() {
        sending?.cancel()
        sending = nil
        endBackgroundTask()
    }

    private func endBackgroundTask() {
        guard backgroundTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(backgroundTask)
        backgroundTask = .invalid
    }

    private func persist() {
        guard let file else { return }
        let snapshot = queue
        disk.async {
            if snapshot.entries.isEmpty {
                try? FileManager.default.removeItem(at: file)
                return
            }
            do {
                try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                let data = try JSONEncoder().encode(snapshot)
                try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            } catch {
                // Events are optional and remain available in memory.
            }
        }
    }
}

enum MealRatingPrompt {
    static let daysKey = "macroMesh.rating.savedDays"
    static let versionKey = "macroMesh.rating.requestedVersion"
    static let dateKey = "macroMesh.rating.requestedAt"
    static let correctionKey = "macroMesh.rating.lastCorrection"

    static func eligible(days: Set<String>, version: String, previousVersion: String?, previousRequest: Date?,
                         now: Date, onboarding: Bool, recovering: Bool, corrected: Bool) -> Bool {
        days.count >= 3 && version != previousVersion &&
            (previousRequest.map { now.timeIntervalSince($0) >= 3 * 24 * 60 * 60 } ?? true) &&
            !onboarding && !recovering && !corrected
    }

    static func reset(_ defaults: UserDefaults = .standard) {
        for key in [daysKey, versionKey, dateKey, correctionKey] { defaults.removeObject(forKey: key) }
    }

    static func recordCorrection(now: Date = Date(), defaults: UserDefaults = .standard) {
        defaults.set(now, forKey: correctionKey)
    }

    static func successfulSave(onboarding: Bool, recovering: Bool, corrected: Bool, now: Date = Date(),
                               defaults: UserDefaults = .standard) -> Bool {
        guard !ProcessInfo.processInfo.arguments.contains("--macromesh-ui-testing"),
              !ProcessInfo.processInfo.arguments.contains("--macromesh-onboarding-testing"),
              let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String else { return false }
        let date = DateParser.calendarDayString(from: now)
        var days = Set(defaults.stringArray(forKey: daysKey) ?? [])
        if days.count < 3 {
            days.insert(date)
            defaults.set(days.sorted(), forKey: daysKey)
        }
        let recentCorrection = (defaults.object(forKey: correctionKey) as? Date).map { now.timeIntervalSince($0) < 60 } ?? false
        guard eligible(days: days, version: version, previousVersion: defaults.string(forKey: versionKey),
                       previousRequest: defaults.object(forKey: dateKey) as? Date, now: now,
                       onboarding: onboarding, recovering: recovering, corrected: corrected || recentCorrection) else { return false }
        defaults.set(version, forKey: versionKey)
        defaults.set(now, forKey: dateKey)
        return true
    }
}

@MainActor
final class NetworkMonitor: ObservableObject {
    static let shared = NetworkMonitor()
    @Published private(set) var isOnline = true
    @Published private(set) var isExpensive = false
    private let monitor = NWPathMonitor()
    private var pendingUpdate: Task<Void, Never>?

    private init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status == .satisfied
            let expensive = path.isExpensive
            Task { @MainActor in self?.update(online: online, expensive: expensive) }
        }
        monitor.start(queue: DispatchQueue(label: "MacroMesh.network"))
    }

    private func update(online: Bool, expensive: Bool) {
        pendingUpdate?.cancel()
        isExpensive = expensive
        if online {
            isOnline = true
        } else {
            pendingUpdate = Task {
                try? await Task.sleep(for: .seconds(2))
                if !Task.isCancelled { isOnline = false }
            }
        }
    }
}

struct OfflineStatusBanner: View {
    @ObservedObject private var network = NetworkMonitor.shared

    var body: some View {
        if !network.isOnline {
            Label("Offline. Reconnect to refresh or save.", systemImage: "wifi.slash")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(10)
                .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 10))
        }
    }
}

enum BackendRetryPolicy {
    static func shouldRetry(method: String?, status: Int? = nil, error: Error? = nil) -> Bool {
        guard method == "GET" else { return false }
        if let status { return [502, 503, 504].contains(status) }
        guard let error else { return false }
        return BackendService.mapTransportError(error) == .offline
    }
}

final class AppErrorReporter: NSObject, MXMetricManagerSubscriber {
    static let shared = AppErrorReporter()
    static let preferenceKey = "macroMesh.shareDiagnostics"
    private let queue = DispatchQueue(label: "MacroMesh.diagnostics")
    private var entries: [[String: Any]] = []
    private var flushScheduled = false

    func start() { MXMetricManager.shared.add(self) }

    func backendFailure(path: String, status: Int) {
        // Only fixed categories are sent. URLs and user identifiers stay on the phone.
        let route = switch path {
        case "/api/dashboard": "dashboard"
        case "/api/meals": "meals"
        case "/api/meal-assistant": "assistant"
        case "/api/food-search", "/api/barcode-lookup": "search"
        case "/api/profile": "profile"
        case "/api/session", "/api/session/guest": "session"
        default: "other"
        }
        record(["kind": "backend", "route": route, "status": status])
    }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        for payload in payloads {
            for crash in payload.crashDiagnostics?.prefix(4) ?? [] {
                record(["kind": "crash", "signal": crash.signal?.intValue ?? 0,
                        "exception": crash.exceptionType?.intValue ?? 0,
                        "frameOffsets": Self.appFrameOffsets(crash.callStackTree)])
            }
            for hang in payload.hangDiagnostics?.prefix(4) ?? [] {
                let ms = hang.hangDuration.converted(to: .milliseconds).value
                guard ms.isFinite else { continue }
                record(["kind": "hang", "durationMs": Int(max(0, min(ms, 3_600_000))),
                        "frameOffsets": Self.appFrameOffsets(hang.callStackTree)])
            }
        }
    }

    private static func appFrameOffsets(_ stack: MXCallStackTree) -> [Int] {
        guard let summary = try? JSONSerialization.jsonObject(with: stack.jsonRepresentation()) else { return [] }
        var pending: [Any] = [summary]
        var offsets: [Int] = []
        while let value = pending.popLast(), offsets.count < 8 {
            if let frames = value as? [Any] {
                pending.append(contentsOf: frames.reversed())
            } else if let frame = value as? [String: Any] {
                if frame["binaryName"] as? String == "MacroMesh",
                   let offset = frame["offsetIntoBinaryTextSegment"] as? Int, offset >= 0 {
                    offsets.append(offset)
                }
                for key in ["callStacks", "callStackRootFrames", "subFrames"] {
                    if let child = frame[key] { pending.append(child) }
                }
            }
        }
        return offsets
    }

    private func record(_ entry: [String: Any]) {
        guard UserDefaults.standard.bool(forKey: Self.preferenceKey) else { return }
        queue.async { [self] in
            if entries.count < 12 { entries.append(entry) }
            guard !flushScheduled else { return }
            flushScheduled = true
            queue.asyncAfter(deadline: .now() + 60) { [self] in flush() }
        }
    }

    private func flush() {
        flushScheduled = false
        let events = entries
        entries.removeAll()
        guard UserDefaults.standard.bool(forKey: Self.preferenceKey), !events.isEmpty else { return }
        let os = ProcessInfo.processInfo.operatingSystemVersion
        var request = URLRequest(url: BackendService.baseURL.appendingPathComponent("api/diagnostics"))
        request.httpMethod = "POST"
        request.timeoutInterval = 8
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("ios", forHTTPHeaderField: "X-Calorie-Compass-Client")
        request.httpBody = try? JSONSerialization.data(withJSONObject: [
            "appVersion": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0",
            "build": Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "0",
            "osVersion": "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
            "events": events
        ])
        guard request.httpBody != nil else { return }
        URLSession.shared.dataTask(with: request) { _, _, _ in }.resume()
    }
}

enum AppStabilityEvent: Equatable {
    case networkFailure(screen: String, message: String)
    case retry(screen: String)
    case duplicateSubmissionBlocked(screen: String)
    case unsupportedFeature(feature: String)
}

protocol AppStabilityReporting {
    func record(_ event: AppStabilityEvent)
}

struct ConsoleStabilityReporter: AppStabilityReporting {
    func record(_ event: AppStabilityEvent) {
        #if DEBUG
        print("[stability] \(event)")
        #endif
    }
}

struct RetryCopy {
    static func offlineMessage(action: String) -> String {
        "We couldn’t \(action) because the network is unavailable. Your current screen is safe; reconnect and try again."
    }

    static func nonDestructiveFailure(action: String, error: Error) -> String {
        "We couldn’t \(action). Nothing was deleted or overwritten. \(error.localizedDescription)"
    }

    static func recoveryMessage(action: String, error: Error) -> String {
        "We’re setting things up and couldn’t \(action) yet. Your guest session is safe — try again in a moment. \(error.localizedDescription)"
    }
}
