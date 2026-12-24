import Foundation
import SwiftUI

struct SessionResponse: Codable, Equatable {
    let account: AccountSnapshot?
    let user: SessionUser?
}

struct AccountSnapshot: Codable, Equatable {
    let mode: String?
    let title: String?
    let description: String?
    let persistenceLabel: String?
    let providers: [AuthProviderSnapshot]?
}

struct AuthProviderSnapshot: Codable, Equatable, Identifiable {
    let id: String
    let label: String?
    let status: String?
    let detail: String?

    var displayLabel: String { label ?? id.capitalized }
    var isAvailable: Bool { status?.lowercased() == "available" }
}

struct SessionUser: Codable, Equatable {
    let id: String
    let name: String?
    let mode: String?
}

enum NativeSessionState: Equatable {
    case unknown
    case loading
    case guest(SessionResponse)
    case authenticated(SessionResponse)
    case unauthenticated(message: String)
    case expired(message: String)
    case offline(message: String)

    var isActionBlocked: Bool {
        switch self {
        case .unknown, .loading, .expired, .offline:
            return true
        case .guest, .authenticated, .unauthenticated:
            return false
        }
    }

    var isPreparingSession: Bool {
        switch self {
        case .unknown, .loading:
            return true
        case .guest, .authenticated, .unauthenticated, .expired, .offline:
            return false
        }
    }

    var sessionResponse: SessionResponse? {
        switch self {
        case .guest(let response), .authenticated(let response):
            return response
        case .unknown, .loading, .unauthenticated, .expired, .offline:
            return nil
        }
    }

    var authSession: AuthSession {
        switch self {
        case .guest(let response):
            return AuthSession(
                mode: .guest,
                userId: response.user?.id,
                displayName: response.user?.name,
                provider: nil,
                canUpgradeGuest: true,
                signInAvailability: .available
            )
        case .authenticated(let response):
            return AuthSession(
                mode: .account,
                userId: response.user?.id,
                displayName: response.user?.name,
                provider: .apple,
                canUpgradeGuest: false,
                signInAvailability: .available
            )
        case .unknown, .loading, .unauthenticated, .expired, .offline:
            return .unauthenticated
        }
    }

    var banner: SessionBannerModel? {
        switch self {
        case .unknown, .loading:
            return SessionBannerModel(title: "Setting up MacroMesh", message: "One moment while we prepare your guest session.", systemImage: "hourglass", tint: .blue)
        case .guest(let response):
            return SessionBannerModel(title: response.account?.title ?? "Guest mode", message: response.account?.description ?? "Saved to this device session.", systemImage: "person.crop.circle", tint: .orange)
        case .authenticated:
            return nil
        case .unauthenticated(let message):
            return SessionBannerModel(title: "Sign in unavailable", message: message, systemImage: "person.crop.circle.badge.exclamationmark", tint: .orange)
        case .expired(let message):
            return SessionBannerModel(title: "Session expired", message: message, systemImage: "lock.trianglebadge.exclamationmark", tint: .red)
        case .offline(let message):
            return SessionBannerModel(title: "Offline", message: message, systemImage: "wifi.slash", tint: .gray)
        }
    }

    static func fromSessionResponse(_ response: SessionResponse) -> NativeSessionState {
        guard let user = response.user else {
            return .unauthenticated(message: "MacroMesh couldn’t find an active session. Try again to continue.")
        }
        if user.mode?.lowercased() == "guest" || response.account?.mode?.lowercased() == "guest" {
            return .guest(response)
        }
        return .authenticated(response)
    }

    /// What a failed request says about the session. Losing the connection says nothing about who is signed in, so a
    /// working session stays; otherwise one bad moment would empty Today and lock Log until someone reconnected by hand.
    func after(_ error: Error) -> NativeSessionState {
        let mapped = NativeSessionState.fromError(error)
        switch mapped {
        case .expired:
            return mapped
        case .offline:
            if case .unauthenticated = self { return mapped }
            return self
        default:
            return self
        }
    }

    /// The app never got a session to work with, so it should try again once it can.
    var needsReconnect: Bool {
        switch self {
        case .offline, .unauthenticated: return true
        case .unknown, .loading, .guest, .authenticated, .expired: return false
        }
    }

    static func fromError(_ error: Error) -> NativeSessionState {
        guard let backendError = error as? BackendError else {
            return .unauthenticated(message: error.localizedDescription)
        }
        switch backendError {
        case .offline:
            return .offline(message: backendError.localizedDescription)
        case .unauthorized, .forbidden:
            return .expired(message: backendError.localizedDescription)
        default:
            return .unauthenticated(message: backendError.localizedDescription)
        }
    }
}

struct SessionBannerModel: Equatable {
    let title: String
    let message: String
    let systemImage: String
    let tint: Color

    static func == (lhs: SessionBannerModel, rhs: SessionBannerModel) -> Bool {
        lhs.title == rhs.title && lhs.message == rhs.message && lhs.systemImage == rhs.systemImage
    }
}

final class SessionStore: ObservableObject {
    @Published private(set) var state: NativeSessionState = .unknown
    private var isRefreshing = false
    /// The credential `state` was loaded with.
    private var loadedToken: String?
    private let storage: SecureAuthStorage

    init(storage: SecureAuthStorage = KeychainAuthStorage()) {
        self.storage = storage
    }

    func refresh() {
        guard !isRefreshing else { return }
        if ProcessInfo.processInfo.arguments.contains("--macromesh-ui-testing") {
            state = .guest(SessionResponse(
                account: nil,
                user: SessionUser(id: "ui-test-user", name: "UI Test", mode: "guest")
            ))
            return
        }
        isRefreshing = true
        let requestedToken = storage.readBackendSessionToken()
        // Checking the same session again keeps its meals on screen.
        if state.sessionResponse == nil || requestedToken != loadedToken { state = .loading }
        BackendService.fetchSession { [weak self] result in
            DispatchQueue.main.async {
                guard let self else { return }
                guard self.resumeRefresh(for: requestedToken) else { return }
                switch result {
                case .success(let response):
                    if response.user == nil {
                        // Guest creation sends no bearer token. Keep the old credential until
                        // its replacement is ready, without granting access to expired history.
                        self.bootstrapGuestSession(replacing: requestedToken)
                    } else {
                        self.loadedToken = requestedToken
                        self.state = NativeSessionState.fromSessionResponse(response)
                    }
                case .failure(let error):
                    if requestedToken == nil {
                        self.bootstrapGuestSession(replacing: nil)
                    } else {
                        self.state = self.state.sessionResponse == nil
                            ? NativeSessionState.fromError(error) : self.state.after(error)
                    }
                }
            }
        }
    }

    /// Picks up where a failed start left off, once the phone is back online or the app is opened again.
    func reconnectIfNeeded() {
        if state.needsReconnect { refresh() }
    }

    // A sign-in or sign-out may have changed the credential while the request ran.
    private func resumeRefresh(for requestedToken: String?) -> Bool {
        isRefreshing = false
        guard storage.readBackendSessionToken() == requestedToken else {
            refresh()
            return false
        }
        return true
    }

    private func bootstrapGuestSession(replacing requestedToken: String?) {
        isRefreshing = true
        state = .loading
        BackendService.createGuestSession { [weak self] result in
            DispatchQueue.main.async {
                guard let self, self.resumeRefresh(for: requestedToken) else { return }
                switch result {
                case .success(let response):
                    do {
                        try self.storage.saveBackendSessionToken(response.session.token)
                    } catch {
                        self.state = .unauthenticated(message: "Guest mode is ready, but secure device storage is unavailable. You can retry or continue in the web app.")
                        return
                    }
                    self.loadedToken = self.storage.readBackendSessionToken()
                    self.state = NativeSessionState.fromSessionResponse(response.sessionResponse)
                case .failure(let error):
                    self.state = NativeSessionState.fromError(error)
                }
            }
        }
    }

    func apply(_ error: Error) {
        let next = state.after(error)
        if next != state { state = next }
    }
}

struct SessionBannerView: View {
    let model: SessionBannerModel
    let onRetry: (() -> Void)?
    let onDismiss: (() -> Void)?

    init(model: SessionBannerModel, onRetry: (() -> Void)? = nil, onDismiss: (() -> Void)? = nil) {
        self.model = model
        self.onRetry = onRetry
        self.onDismiss = onDismiss
    }

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Image(systemName: model.systemImage)
                .foregroundColor(model.tint)
                .font(.mm(.caption, .semibold))
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 2) {
                Text(model.title)
                    .font(.mm(.caption, .semibold))
                Text(model.message)
                    .font(.mm(.caption2))
                    .foregroundColor(MacroMeshTheme.muted)
            }

            Spacer(minLength: 8)
            if let onRetry {
                Button("Try again", action: onRetry)
                    .font(.mm(.footnote, .semibold))
                    .buttonStyle(TextButtonStyle())
            }
            if let onDismiss {
                Button(action: onDismiss) {
                    Image(systemName: "xmark")
                        .font(.mm(.caption2))
                        .foregroundColor(MacroMeshTheme.muted)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Dismiss session status")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(MacroMeshTokens.field)
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }
}
