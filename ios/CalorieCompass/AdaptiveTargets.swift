import Foundation

// MARK: - Models (mirror app/api/adaptive-targets and lib/adaptive-targets/engine.ts)

struct CalorieOption: Codable, Equatable {
    let calories: Int
    let ratePerWeekLbs: Double
}

struct CalorieOptions: Codable, Equatable {
    let maintain: CalorieOption
    let lose: CalorieOption
    let gain: CalorieOption
}

struct AdaptiveDataCoverage: Codable, Equatable {
    let weighIns: Int
    let loggedDays: Int
    let windowDays: Int
    let spanDays: Int
}

struct AdaptivePreview: Codable, Equatable {
    /// "adaptive" once intake and weigh-ins are enough to measure real maintenance, otherwise "formula".
    let mode: String
    let confidence: String
    let trendWeightLbs: Double?
    let weeklyTrendChangeLbs: Double?
    let estimatedMaintenance: Int
    let options: CalorieOptions
    let goalCalories: Int
    let recommendedCalories: Int
    let change: Int
    let goalReached: Bool
    let data: AdaptiveDataCoverage
    let needs: [String]
    let summary: String

    var isMeasured: Bool { mode == "adaptive" }
}

struct AdaptiveSettings: Codable, Equatable {
    let enabled: Bool
    let goal: String
    let goalWeightLbs: Double?
    let weeklyRateLbs: Double?
    let dailyCalorieGoal: Int
    let proteinGoal: Int
}

struct AdaptiveCheckInRecord: Codable, Equatable, Identifiable {
    var id: String { day }
    let day: String
    let mode: String
    let confidence: String
    let trendWeightLbs: Double?
    let weeklyTrendChangeLbs: Double?
    let estimatedMaintenance: Int
    let maintainCalories: Int
    let loseCalories: Int
    let gainCalories: Int
    let previousCalorieGoal: Int
    let newCalorieGoal: Int
    let applied: Bool
    let summary: String
}

struct DailyIntakeTotal: Codable, Equatable {
    let day: String
    let calories: Int
}

struct AdaptiveStateResponse: Codable, Equatable {
    let settings: AdaptiveSettings
    let preview: AdaptivePreview
    let lastCheckIn: AdaptiveCheckInRecord?
    let checkInDue: Bool
    let nextCheckInDay: String
    let history: [AdaptiveCheckInRecord]
    let recentIntake: [DailyIntakeTotal]?
}

struct AdaptiveCheckInResponse: Codable, Equatable {
    /// checked_in, already_checked_in, not_due, disabled or no_profile.
    let status: String
    let checkIn: AdaptiveCheckInRecord?
    let nextCheckInDay: String?

    var changedTargets: Bool { status == "checked_in" && (checkIn?.applied ?? false) }
}

struct AdaptiveSettingsPatch: Encodable {
    var enabled: Bool?
    var goalWeightLbs: Double??
    var weeklyRateLbs: Double??

    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if let enabled { try container.encode(enabled, forKey: .enabled) }
        // Double?? lets us send an explicit null to clear a value, or leave the key out to keep it.
        if let goalWeightLbs { try container.encode(goalWeightLbs, forKey: .goalWeightLbs) }
        if let weeklyRateLbs { try container.encode(weeklyRateLbs, forKey: .weeklyRateLbs) }
    }

    enum CodingKeys: String, CodingKey { case enabled, goalWeightLbs, weeklyRateLbs }
}

struct AdaptiveCheckInRequest: Encodable {
    let averageActiveEnergyKcal: Double?
    let force: Bool
}

struct HealthWeightSample: Codable, Equatable {
    let externalId: String
    let day: String
    let weightLbs: Double
    let bodyFatPercent: Double?
    let measuredAt: String
}

struct HealthWeightSyncRequest: Encodable {
    let samples: [HealthWeightSample]
    let deletedExternalIds: [String]
}

struct HealthWeightSyncResponse: Codable, Equatable {
    let inserted: Int
    let updated: Int
    let deleted: Int
    let latestWeightLbs: Double?
}

extension HealthWeightSyncResponse {
    func addingPage(_ page: Self) -> Self {
        Self(inserted: inserted + page.inserted, updated: updated + page.updated,
             deleted: deleted + page.deleted, latestWeightLbs: page.latestWeightLbs)
    }

    var syncSummary: String {
        let parts = [(inserted, "added"), (updated, "updated"), (deleted, "removed")]
            .filter { $0.0 > 0 }
            .map { "\($0.0) \($0.1)" }
        return parts.isEmpty ? "No new weigh-ins found." : "Apple Health weigh-ins: " + parts.joined(separator: ", ") + "."
    }
}

// MARK: - API

private struct EmptyBody: Encodable {}

enum AdaptiveTargetsAPI {
    static func fetchState() async throws -> AdaptiveStateResponse {
        try await call(path: "api/adaptive-targets", method: "GET", body: Optional<EmptyBody>.none)
    }

    static func updateSettings(_ patch: AdaptiveSettingsPatch) async throws -> AdaptiveStateResponse {
        try await call(path: "api/adaptive-targets", method: "PATCH", body: patch)
    }

    static func checkIn(averageActiveEnergyKcal: Double?, force: Bool = false) async throws -> AdaptiveCheckInResponse {
        try await call(
            path: "api/adaptive-targets/check-in",
            method: "POST",
            body: AdaptiveCheckInRequest(averageActiveEnergyKcal: averageActiveEnergyKcal, force: force)
        )
    }

    static func syncWeights(_ request: HealthWeightSyncRequest) async throws -> HealthWeightSyncResponse {
        try await call(path: "api/weight-entries/sync", method: "POST", body: request)
    }

    private static func call<Body: Encodable, Response: Decodable>(path: String, method: String, body: Body?) async throws -> Response {
        try await withCheckedThrowingContinuation { continuation in
            BackendService.sendJSON(path: path, method: method, body: body) { (result: Result<Response, Error>) in
                continuation.resume(with: result)
            }
        }
    }
}

// MARK: - Display helpers

enum AdaptiveTargetsCopy {
    static func calories(_ value: Int) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        return formatter.string(from: NSNumber(value: value)) ?? "\(value)"
    }

    static func rate(_ lbsPerWeek: Double, unit: String = "lb") -> String {
        lbsPerWeek <= 0 ? "Hold steady" : String(format: "%.1f \(unit)/week", lbsPerWeek)
    }

    /// Which of the three numbers matches the person's goal.
    static func activeOption(goal: String, goalReached: Bool) -> String {
        if goalReached { return "MAINTAIN" }
        return goal
    }
}
