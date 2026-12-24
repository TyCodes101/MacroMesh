import Foundation
import HealthKit

/// Apple Health connection: reads weight (including smart scales such as Withings, Renpho or Eufy that write to
/// Apple Health), optional body fat and active energy, and can write daily dietary energy back.
///
/// Nothing is requested until the person turns it on. HealthKit never says whether read access was granted, so the
/// app just reads what it can and falls back to manual weigh-ins.
@MainActor
final class HealthSyncStore: ObservableObject {
    static let shared = HealthSyncStore()

    enum Keys {
        static let connected = "macroMesh.health.connected"
        static let writeDietaryEnergy = "macroMesh.health.writeDietaryEnergy"
        static let weightAnchor = "macroMesh.health.weightAnchor"
        static let lastSync = "macroMesh.health.lastSync"
        static let owner = "macroMesh.health.owner"
        static let writtenDays = "macroMesh.health.writtenDays"
    }

    /// Weigh-ins this far back are imported on first connect.
    static let initialImportDays = 90
    static let pageSize = 400

    @Published private(set) var isConnected: Bool
    @Published private(set) var writesDietaryEnergy: Bool
    @Published private(set) var lastSync: Date?
    @Published private(set) var isSyncing = false
    @Published private(set) var lastError: String?

    private let store: HKHealthStore?
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        store = HKHealthStore.isHealthDataAvailable() ? HKHealthStore() : nil
        isConnected = defaults.bool(forKey: Keys.connected)
        writesDietaryEnergy = defaults.bool(forKey: Keys.writeDietaryEnergy)
        lastSync = defaults.object(forKey: Keys.lastSync) as? Date
    }

    var isAvailable: Bool { store != nil }

    private static let bodyMass = HKQuantityType(.bodyMass)
    private static let bodyFat = HKQuantityType(.bodyFatPercentage)
    private static let activeEnergy = HKQuantityType(.activeEnergyBurned)
    private static let dietaryEnergy = HKQuantityType(.dietaryEnergyConsumed)

    /// Asks for Health access. Only called from the person's own tap on "Connect Apple Health".
    func connect(writeDietaryEnergy: Bool) async -> Bool {
        guard let store else {
            lastError = "Apple Health isn't available on this device."
            return false
        }
        do {
            let share: Set<HKSampleType> = writeDietaryEnergy ? [Self.dietaryEnergy] : []
            try await store.requestAuthorization(toShare: share, read: [Self.bodyMass, Self.bodyFat, Self.activeEnergy])
            isConnected = true
            writesDietaryEnergy = writeDietaryEnergy
            defaults.set(true, forKey: Keys.connected)
            defaults.set(writeDietaryEnergy, forKey: Keys.writeDietaryEnergy)
            lastError = nil
            return true
        } catch {
            lastError = "Apple Health didn't connect. You can still log weight by hand."
            return false
        }
    }

    /// Stops syncing. Weigh-ins already imported stay in MacroMesh; access itself is managed in the Health app.
    func disconnect() {
        isConnected = false
        writesDietaryEnergy = false
        defaults.set(false, forKey: Keys.connected)
        defaults.set(false, forKey: Keys.writeDietaryEnergy)
        defaults.removeObject(forKey: Keys.weightAnchor)
    }

    /// The anchor records what one account already received. Another account on this phone starts from a fresh import.
    func prepareOwner(_ userID: String) {
        let previous = defaults.string(forKey: Keys.owner)
        guard previous != userID else { return }
        defaults.set(userID, forKey: Keys.owner)
        // No recorded owner means an update from an older version, where the anchor belongs to the current account.
        if previous != nil { defaults.removeObject(forKey: Keys.weightAnchor) }
        // Calories another account wrote stay in Health. This account only corrects its own days.
        defaults.removeObject(forKey: Keys.writtenDays)
    }

    /// Sends new, changed and deleted Apple Health weigh-ins to MacroMesh. Safe to call often: it resumes from the
    /// last anchor and the server ignores samples it already has.
    @discardableResult
    func syncWeights() async -> HealthWeightSyncResponse? {
        guard isConnected, let store, !isSyncing else { return nil }
        isSyncing = true
        defer { isSyncing = false }

        let owner = defaults.string(forKey: Keys.owner)
        let anchor = loadAnchor()
        let start = Calendar.current.date(byAdding: .day, value: -Self.initialImportDays, to: Date()) ?? Date()
        let predicate = anchor == nil ? HKQuery.predicateForSamples(withStart: start, end: nil) : nil

        do {
            let (added, deleted, newAnchor) = try await anchoredWeights(store: store, predicate: predicate, anchor: anchor)
            let bodyFat = try await bodyFatReadings(store: store, near: added)
            let samples = added.compactMap { HealthWeightMapper.sample(from: $0, bodyFat: bodyFat) }
            var lastResponse: HealthWeightSyncResponse?

            let deletedIds = deleted.map { $0.uuid.uuidString }
            if samples.isEmpty && deletedIds.isEmpty {
                saveAnchor(newAnchor, owner: owner)
                markSynced()
                return nil
            }
            for page in HealthWeightMapper.pages(samples: samples, deleted: deletedIds, size: Self.pageSize) {
                let result = try await AdaptiveTargetsAPI.syncWeights(page)
                lastResponse = lastResponse?.addingPage(result) ?? result
            }
            // Only move the anchor once every page reached the server, so a failed sync retries next time.
            saveAnchor(newAnchor, owner: owner)
            markSynced()
            return lastResponse
        } catch {
            lastError = "Couldn't sync Apple Health weights. We'll try again next time."
            return nil
        }
    }

    /// Average daily active energy over the last `days` days, or nil when there are fewer than 7 days of data.
    func averageActiveEnergy(days: Int = 21) async -> Double? {
        guard isConnected, let store else { return nil }
        let calendar = Calendar.current
        let end = calendar.startOfDay(for: Date())
        guard let start = calendar.date(byAdding: .day, value: -days, to: end) else { return nil }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end)
        let descriptor = HKStatisticsCollectionQueryDescriptor(
            predicate: HKSamplePredicate.quantitySample(type: Self.activeEnergy, predicate: predicate),
            options: .cumulativeSum,
            anchorDate: start,
            intervalComponents: DateComponents(day: 1)
        )
        do {
            let collection = try await descriptor.result(for: store)
            var totals: [Double] = []
            collection.enumerateStatistics(from: start, to: end) { statistics, _ in
                if let sum = statistics.sumQuantity()?.doubleValue(for: .kilocalorie()), sum > 0 { totals.append(sum) }
            }
            guard totals.count >= 7 else { return nil }
            return totals.reduce(0, +) / Double(totals.count)
        } catch {
            return nil
        }
    }

    /// Writes one dietary energy sample per finished day. A stable sync identifier means re-writing a day replaces it.
    func writeDietaryEnergy(_ totals: [DailyIntakeTotal]) async {
        guard isConnected, writesDietaryEnergy, let store,
              store.authorizationStatus(for: Self.dietaryEnergy) == .sharingAuthorized else { return }
        let owner = defaults.string(forKey: Keys.owner)
        var written = Set(defaults.stringArray(forKey: Keys.writtenDays) ?? [])
        let samples = totals.compactMap { HealthWeightMapper.dietarySample(for: $0, type: Self.dietaryEnergy) }
        if !samples.isEmpty, (try? await store.save(samples)) != nil {
            written.formUnion(totals.filter { $0.calories > 0 }.map(\.day))
        }
        // A day whose meals were all deleted has no total to overwrite the old one, so take that sample out.
        let (window, emptied) = HealthWeightMapper.emptiedDays(written: written, totals: totals)
        if !emptied.isEmpty {
            let own = HKQuery.predicateForObjects(
                withMetadataKey: HKMetadataKeySyncIdentifier,
                allowedValues: emptied.map(HealthWeightMapper.dietaryIdentifier)
            )
            if (try? await store.deleteObjects(of: Self.dietaryEnergy, predicate: own)) != nil { written.subtract(emptied) }
        }
        guard defaults.string(forKey: Keys.owner) == owner else { return }
        defaults.set(written.intersection(window).sorted(), forKey: Keys.writtenDays)
    }

    // MARK: - HealthKit queries

    private func anchoredWeights(
        store: HKHealthStore,
        predicate: NSPredicate?,
        anchor: HKQueryAnchor?
    ) async throws -> ([HKQuantitySample], [HKDeletedObject], HKQueryAnchor?) {
        let descriptor = HKAnchoredObjectQueryDescriptor(
            predicates: [.quantitySample(type: Self.bodyMass, predicate: predicate)],
            anchor: anchor
        )
        let result = try await descriptor.result(for: store)
        return (result.addedSamples, result.deletedObjects, result.newAnchor)
    }

    private func bodyFatReadings(store: HKHealthStore, near weights: [HKQuantitySample]) async throws -> [HKQuantitySample] {
        guard let first = weights.map(\.startDate).min(), let last = weights.map(\.startDate).max() else { return [] }
        let predicate = HKQuery.predicateForSamples(
            withStart: first.addingTimeInterval(-HealthWeightMapper.bodyFatMatchWindow),
            end: last.addingTimeInterval(HealthWeightMapper.bodyFatMatchWindow)
        )
        let descriptor = HKSampleQueryDescriptor(
            predicates: [.quantitySample(type: Self.bodyFat, predicate: predicate)],
            sortDescriptors: [SortDescriptor(\.startDate)]
        )
        return (try? await descriptor.result(for: store)) ?? []
    }

    // MARK: - Persistence

    private func loadAnchor() -> HKQueryAnchor? {
        guard let data = defaults.data(forKey: Keys.weightAnchor) else { return nil }
        return try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: data)
    }

    private func saveAnchor(_ anchor: HKQueryAnchor?, owner: String?) {
        // The account may have changed, or syncing stopped, while the pages were being sent.
        guard isConnected, defaults.string(forKey: Keys.owner) == owner else { return }
        guard let anchor, let data = try? NSKeyedArchiver.archivedData(withRootObject: anchor, requiringSecureCoding: true) else { return }
        defaults.set(data, forKey: Keys.weightAnchor)
    }

    private func markSynced() {
        lastError = nil
        let now = Date()
        lastSync = now
        defaults.set(now, forKey: Keys.lastSync)
    }
}

/// Pure mapping between HealthKit samples and the sync payload, kept separate so it can be unit tested.
enum HealthWeightMapper {
    /// Smart scales write weight and body fat at the same moment; anything within 10 minutes is the same weigh-in.
    static let bodyFatMatchWindow: TimeInterval = 10 * 60

    /// The ranges the server accepts. Health can hold readings outside them, such as a 0% body fat glitch.
    static let weightRange = 50.0...1000.0
    static let bodyFatRange = 2.0...75.0

    static func localDay(_ date: Date, calendar: Calendar = DateParser.userGregorianCalendar) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func sample(from weight: HKQuantitySample, bodyFat: [HKQuantitySample], calendar: Calendar = DateParser.userGregorianCalendar) -> HealthWeightSample? {
        // Some scales note where the reading was taken. That says which day it was, wherever the phone is now.
        var calendar = calendar
        if let zone = (weight.metadata?[HKMetadataKeyTimeZone] as? String).flatMap(TimeZone.init(identifier:)) { calendar.timeZone = zone }
        let pounds = weight.quantity.doubleValue(for: .pound())
        let matchedFat = bodyFat
            .filter { abs($0.startDate.timeIntervalSince(weight.startDate)) <= bodyFatMatchWindow }
            .min { abs($0.startDate.timeIntervalSince(weight.startDate)) < abs($1.startDate.timeIntervalSince(weight.startDate)) }
            .map { $0.quantity.doubleValue(for: .percent()) * 100 }
        return makeSample(
            id: weight.uuid.uuidString,
            date: weight.startDate,
            pounds: pounds,
            bodyFatPercent: matchedFat,
            calendar: calendar
        )
    }

    static func makeSample(id: String, date: Date, pounds: Double, bodyFatPercent: Double?, calendar: Calendar = DateParser.userGregorianCalendar) -> HealthWeightSample? {
        let weight = (pounds * 10).rounded() / 10
        guard weightRange.contains(weight) else { return nil }
        let bodyFat = bodyFatPercent.map { ($0 * 10).rounded() / 10 }.flatMap { bodyFatRange.contains($0) ? $0 : nil }
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = calendar.timeZone
        return HealthWeightSample(
            externalId: id,
            day: localDay(date, calendar: calendar),
            weightLbs: weight,
            bodyFatPercent: bodyFat,
            measuredAt: formatter.string(from: date)
        )
    }

    /// Splits a large first import into server-sized requests. Deletions ride along, up to `size` per page.
    static func pages(samples: [HealthWeightSample], deleted: [String], size: Int) -> [HealthWeightSyncRequest] {
        guard size > 0 else { return [] }
        var pages: [HealthWeightSyncRequest] = []
        var index = 0
        repeat {
            let slice = Array(samples.dropFirst(index).prefix(size))
            pages.append(HealthWeightSyncRequest(samples: slice, deletedExternalIds: Array(deleted.dropFirst(index).prefix(size))))
            index += size
        } while index < max(samples.count, deleted.count)
        return pages
    }

    static func dietaryIdentifier(_ day: String) -> String { "macromesh-dietary-\(day)" }

    /// The 7 finished days the server reports on, and which of the days already written no longer have calories.
    static func emptiedDays(
        written: Set<String>, totals: [DailyIntakeTotal], now: Date = Date(), calendar: Calendar = DateParser.userGregorianCalendar
    ) -> (window: Set<String>, emptied: Set<String>) {
        let window = Set((1...7).compactMap { calendar.date(byAdding: .day, value: -$0, to: now) }.map { localDay($0, calendar: calendar) })
        return (window, written.intersection(window).subtracting(totals.filter { $0.calories > 0 }.map(\.day)))
    }

    static func dietarySample(for total: DailyIntakeTotal, type: HKQuantityType, calendar: Calendar = DateParser.userGregorianCalendar) -> HKQuantitySample? {
        guard total.calories > 0 else { return nil }
        let parts = total.day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3,
              let start = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])),
              let end = calendar.date(byAdding: .day, value: 1, to: start) else { return nil }
        return HKQuantitySample(
            type: type,
            quantity: HKQuantity(unit: .kilocalorie(), doubleValue: Double(total.calories)),
            start: start,
            end: end.addingTimeInterval(-1),
            metadata: [
                HKMetadataKeySyncIdentifier: dietaryIdentifier(total.day),
                HKMetadataKeySyncVersion: Int(Date().timeIntervalSince1970),
            ]
        )
    }
}

/// Runs the Apple Health sync and the weekly adaptive check-in when the app comes to the foreground.
@MainActor
final class AdaptiveTargetsSync {
    static let shared = AdaptiveTargetsSync()
    private var running = false
    private var lastRun: Date?

    /// Saves goal weight and pace from goal setup so the lose and gain numbers use them.
    nonisolated static func saveGoal(_ result: GoalSetupResult, pace: Double) {
        let rate: Double? = result.goal == "MAINTAIN" ? nil : min(max(pace, 0.25), 2)
        Task {
            _ = try? await AdaptiveTargetsAPI.updateSettings(
                AdaptiveSettingsPatch(goalWeightLbs: .some(result.goalWeightLbs), weeklyRateLbs: .some(rate))
            )
        }
    }

    func runOnForeground() {
        // Opening the app several times a minute shouldn't re-run all of this.
        if running || (lastRun.map { abs(Date().timeIntervalSince($0)) < 120 } ?? false) { return }
        running = true
        Task {
            defer { running = false; lastRun = Date() }
            let health = HealthSyncStore.shared
            let synced = await health.syncWeights()
            // A failed or concurrent import must not lock in a week of stale measurements.
            guard !health.isSyncing, !health.isConnected || health.lastError == nil else { return }
            let activeEnergy = await health.averageActiveEnergy()
            guard let outcome = try? await AdaptiveTargetsAPI.checkIn(averageActiveEnergyKcal: activeEnergy) else {
                if synced != nil { NotificationCenter.default.post(name: .macroMeshTargetsChanged, object: nil) }
                return
            }
            if outcome.changedTargets || synced != nil {
                NotificationCenter.default.post(name: .macroMeshTargetsChanged, object: nil)
            }
            if health.writesDietaryEnergy, let state = try? await AdaptiveTargetsAPI.fetchState() {
                if let intake = state.recentIntake { await health.writeDietaryEnergy(intake) }
            }
        }
    }
}
