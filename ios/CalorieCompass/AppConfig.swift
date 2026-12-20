// AppConfig.swift
// MacroMesh iOS
//
// Runtime configuration for non-secret app values only.

import Foundation

struct AppConfig {
    static let baseURLInfoKey = "CALORIE_COMPASS_BASE_URL"
    static let defaultBackendBaseURLString = "https://calorie-compass-chi.vercel.app"
    static let supportEmail = (Bundle.main.object(forInfoDictionaryKey: "MACROMESH_SUPPORT_EMAIL") as? String)
        .flatMap { $0.contains("@") ? $0 : nil } ?? "tylercoxoh@gmail.com"
    /// Public policy pages. Always the production site so App Review and users see the same page.
    static func estimateReportURL(mealID: String) -> URL {
        var url = URLComponents()
        url.scheme = "mailto"
        url.path = supportEmail
        url.queryItems = [URLQueryItem(name: "subject", value: "MacroMesh estimate"), URLQueryItem(name: "body", value: "Meal ID: \(mealID)")]
        return url.url ?? supportURL
    }

    static let privacyPolicyURL = URL(string: "\(defaultBackendBaseURLString)/privacy")!
    static let dataUseURL = URL(string: "\(defaultBackendBaseURLString)/privacy#data-collection")!
    static let termsURL = URL(string: "\(defaultBackendBaseURLString)/terms")!
    static let supportURL = URL(string: "\(defaultBackendBaseURLString)/support")!

    let backendBaseURL: URL

    static var current: AppConfig {
        let bundleValue = Bundle.main.object(forInfoDictionaryKey: baseURLInfoKey) as? String
        let environmentValue = ProcessInfo.processInfo.environment[baseURLInfoKey]

        return AppConfig(
            backendBaseURL: resolvedBaseURL(
                bundleValue: bundleValue,
                environmentValue: environmentValue
            )
        )
    }

    static func resolvedBaseURL(bundleValue: String?, environmentValue: String?) -> URL {
        [environmentValue, bundleValue, defaultBackendBaseURLString]
            .compactMap { normalizedURL(from: $0) }
            .first ?? URL(fileURLWithPath: "/")
    }

    private static func normalizedURL(from rawValue: String?) -> URL? {
        guard let rawValue else { return nil }

        let trimmed = rawValue.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              let url = URL(string: trimmed),
              let scheme = url.scheme?.lowercased(),
              ["https", "http"].contains(scheme),
              url.host != nil else {
            return nil
        }

        return url
    }
}
