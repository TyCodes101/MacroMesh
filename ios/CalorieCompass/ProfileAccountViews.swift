import AuthenticationServices
import SwiftUI

struct AccountStatusSection: View {
    let response: SessionResponse?

    private var title: String {
        response?.account?.title ?? "Account tools are in progress"
    }

    private var description: String {
        response?.account?.description ?? "Sign in with Apple is optional. You can keep using MacroMesh as a guest at any time."
    }

    private var providers: [AuthProviderSnapshot] {
        response?.account?.providers ?? [
            AuthProviderSnapshot(
                id: "apple",
                label: "Continue with Apple",
                status: "planned",
                detail: "Export your data as a guest or sign in to access meals across devices."
            )
        ]
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Account status")
                .font(.mm(.headline))
            Text(title)
                .font(.mm(.subheadline, .semibold))
            Text(description)
                .font(.mm(.footnote))
                .foregroundColor(MacroMeshTheme.muted)
            ForEach(providers) { provider in
                VStack(alignment: .leading, spacing: 3) {
                    HStack {
                        Text(provider.displayLabel)
                            .font(.mm(.subheadline, .medium))
                        Spacer()
                        Text(provider.isAvailable ? "Available" : "In progress")
                            .font(.mm(.caption))
                            .foregroundColor(provider.isAvailable ? .green : .secondary)
                    }
                    if let detail = provider.detail {
                        Text(detail)
                            .font(.mm(.caption))
                            .foregroundColor(MacroMeshTheme.muted)
                    }
                }
                .padding(12)
                .background(MacroMeshTokens.field, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusMedium, style: .continuous))
            }
        }
        .padding(.top, 12)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Account status. Apple sign-in is optional and guest mode remains available.")
    }
}

struct AccountSignInEntryPoint: View {
    let authSession: AuthSession
    let onSessionChanged: () -> Void
    private let authService = AppleAuthService()
    @State private var interactionState: AuthInteractionState = .idle
    @State private var showDeleteAccountConfirmation = false
    @State private var exportRequestID: UUID?
    @State private var exportToShare: PreparedAccountExport?

    private var accountContent: AccountManagementVisibility {
        AccountManagementContent.visibility(for: authSession)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(authSession.isGuest ? "Guest mode" : "Account")
                .font(.mm(.headline))
            Text(accountContent.message)
                .font(.mm(.footnote))
                .foregroundColor(MacroMeshTheme.muted)

            if authSession.isSignedIn {
                Button {
                    migrateGuestData()
                } label: {
                    Label("Migrate guest data", systemImage: "arrow.triangle.2.circlepath")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(SecondaryCTAButtonStyle())
                .disabled(interactionState.isWorking)
                .accessibilityHint("Moves eligible guest meals, goals, and history into this signed-in account.")

                Button(role: .destructive) {
                    signOut()
                } label: {
                    Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(SecondaryCTAButtonStyle())
                .disabled(interactionState.isWorking)
                .accessibilityHint("Revokes the backend-issued native session when possible and clears local secure storage.")
            } else {
                SignInWithAppleButton(.continue) { request in
                    authService.configureAppleRequest(request)
                } onCompletion: { result in
                    handleAppleAuthorization(result)
                }
                .signInWithAppleButtonStyle(.black)
                .frame(height: 46)
                .disabled(interactionState.isWorking)
                .accessibilityLabel("Continue with Apple")
                .accessibilityHint("Starts Apple's secure sign-in sheet. Guest mode remains available if sign-in fails or is cancelled.")
            }

            Button(action: exportAccountData) {
                Label("Export account data", systemImage: "square.and.arrow.up")
                    .frame(maxWidth: .infinity, minHeight: 20)
            }
            .buttonStyle(SecondaryCTAButtonStyle())
            .disabled(interactionState.isWorking)
            .accessibilityHint("Creates a file with your MacroMesh data that you can save to Files.")
            .background {
                AccountExportSharePresenter(export: exportToShare) { error in
                    exportToShare = nil
                    interactionState = error.map(exportFailure) ?? .idle
                }
                .accessibilityHidden(true)
            }

            Button(role: .destructive) {
                showDeleteAccountConfirmation = true
            } label: {
                Label(authSession.isGuest ? "Delete my data" : "Delete account", systemImage: "trash")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(SecondaryCTAButtonStyle())
            .disabled(interactionState.isWorking)

            switch interactionState {
            case .idle:
                EmptyView()
            case .signingIn:
                ProgressView("Signing in with Apple...")
                    .font(.mm(.caption))
            case .signingOut:
                ProgressView("Signing out...")
                    .font(.mm(.caption))
            case .migratingGuest:
                ProgressView("Migrating guest data...")
                    .font(.mm(.caption))
            case .exportingAccount:
                if exportToShare == nil {
                    ProgressView("Preparing your export…")
                        .font(.mm(.caption))
                }
            case .deletingAccount:
                ProgressView("Deleting account data...")
                    .font(.mm(.caption))
            case .success(let message):
                Text(message)
                    .font(.mm(.caption))
                    .foregroundColor(.green)
            case .error(let message):
                Text(message)
                    .font(.mm(.caption))
                    .foregroundColor(.red)
            }
        }
        .padding(.top, 12)
        .onDisappear {
            guard exportRequestID != nil else { return }
            exportRequestID = nil
            interactionState = .idle
        }
        .alert(isPresented: $showDeleteAccountConfirmation) {
            Alert(
                title: Text(authSession.isGuest ? "Delete my data?" : AccountManagementContent.deleteConfirmationTitle),
                message: Text(authSession.isGuest ? AccountManagementContent.guestDeleteConfirmationMessage : AccountManagementContent.deleteConfirmationMessage),
                primaryButton: .destructive(Text(authSession.isGuest ? "Delete all guest data" : "Delete account and all meals")) {
                    deleteAccount()
                },
                secondaryButton: .cancel()
            )
        }
    }

    private func handleAppleAuthorization(_ result: Result<ASAuthorization, Error>) {
        interactionState = .signingIn
        authService.handleAppleAuthorizationResult(result) { serviceResult in
            DispatchQueue.main.async {
                switch serviceResult {
                case .success(.signedIn):
                    Telemetry.shared.record(.appleSignIn)
                    interactionState = .success("Signed in. Refreshing account status...")
                    onSessionChanged()
                case .success(.unavailable(let message)):
                    interactionState = .error(message)
                case .success:
                    interactionState = .idle
                    onSessionChanged()
                case .failure(.appleSignInCancelled):
                    // Closing Apple's sheet is a choice, not an error.
                    interactionState = .idle
                case .failure(let error):
                    interactionState = .error(error.localizedDescription)
                }
            }
        }
    }

    private func signOut() {
        interactionState = .signingOut
        authService.signOut { result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    interactionState = .success("Signed out. Guest mode is available.")
                    onSessionChanged()
                case .failure(let error):
                    interactionState = .error(error.localizedDescription)
                }
            }
        }
    }

    private func migrateGuestData() {
        interactionState = .migratingGuest
        BackendService.migrateGuestData { result in
            DispatchQueue.main.async {
                switch result {
                case .success(let response):
                    interactionState = .success(response.successMessage)
                    onSessionChanged()
                case .failure(let error):
                    interactionState = .error(AccountManagementContent.failureMessage(action: "migrate guest data", error: error))
                }
            }
        }
    }

    private func exportAccountData() {
        guard !interactionState.isWorking, exportRequestID == nil, exportToShare == nil else { return }
        let id = UUID()
        exportRequestID = id
        interactionState = .exportingAccount
        BackendService.downloadNativeAccountExport { result in
            let prepared: Result<PreparedAccountExport, Error> = result.flatMap { file in
                do {
                    return .success(try file.writeTemporaryCopy())
                } catch {
                    return .failure(BackendError.server("The export file couldn’t be prepared. Try again."))
                }
            }
            DispatchQueue.main.async {
                guard exportRequestID == id else {
                    if case .success(let file) = prepared { file.remove() }
                    return
                }
                exportRequestID = nil
                switch prepared {
                case .success(let file):
                    exportToShare = file
                case .failure(let error):
                    interactionState = exportFailure(error)
                }
            }
        }
    }

    private func exportFailure(_ error: Error) -> AuthInteractionState {
        .error(AccountManagementContent.failureMessage(action: "export account data", error: error))
    }

    private func deleteAccount() {
        interactionState = .deletingAccount
        let isGuest = authSession.isGuest
        let delete = isGuest ? BackendService.deleteGuestData : BackendService.deleteNativeAccount
        delete { result in
            DispatchQueue.main.async {
                switch result {
                case .success:
                    authService.clearLocalSessionAfterAccountDeletion()
                    UserDefaults.standard.removeObject(forKey: AIMealLoggingConsent.storageKey)
                    MealReminderScheduler.shared.reset()
                    // Otherwise the next guest on this phone would import this person's weigh-ins.
                    HealthSyncStore.shared.disconnect()
                    OnboardingState.reset()
                    MealRatingPrompt.reset()
                    Telemetry.shared.dataDeleted(isGuest: isGuest)
                    interactionState = .success(isGuest ? "Your guest data was deleted." : "Your account was deleted. Guest mode is available.")
                    // The next person on this device confirms their age before a new guest session starts.
                    // Clearing the flag swaps in the age check; ContentView starts the session after it, so don't refresh here.
                    (OnboardingSimulation.defaults ?? .standard).set(false, forKey: MacroMeshApp.ageEligibilityKey)
                case .failure(let error):
                    interactionState = .error(AccountManagementContent.failureMessage(action: "delete account data", error: error))
                }
            }
        }
    }
}

struct SessionAndPrivacyNote: View {
    var body: some View {
        Text("Your nutrition data belongs to you. MacroMesh supports Sign in with Apple, export, and account deletion — and nothing is saved until you review it.")
            .font(.mm(.footnote))
            .foregroundColor(MacroMeshTheme.muted)
            .padding(.top, 8)
            .accessibilityLabel("Your nutrition data belongs to you. MacroMesh supports Apple sign in, export, and account deletion.")
    }
}

private enum AuthInteractionState: Equatable {
    case idle
    case signingIn
    case signingOut
    case migratingGuest
    case exportingAccount
    case deletingAccount
    case success(String)
    case error(String)

    var isWorking: Bool {
        switch self {
        case .signingIn, .signingOut, .migratingGuest, .exportingAccount, .deletingAccount:
            return true
        case .idle, .success, .error:
            return false
        }
    }
}

struct AccountManagementVisibility: Equatable {
    let canUseAccountActions: Bool
    let message: String
}

enum AccountManagementContent {
    static let deleteConfirmationTitle = "Delete account?"
    static let deleteConfirmationMessage = "This permanently deletes your MacroMesh account, profile, meal history, saved foods and weight entries."
    static let guestDeleteConfirmationMessage = "This permanently deletes the profile, meal history, saved foods and weight entries tied to this guest session."

    static func visibility(for session: AuthSession) -> AccountManagementVisibility {
        if session.isSignedIn {
            return AccountManagementVisibility(
                canUseAccountActions: true,
                message: "You’re signed in. You can migrate guest data, export your account, delete account data, or sign out."
            )
        }

        return AccountManagementVisibility(
            canUseAccountActions: false,
            message: "You can log meals and delete your data as a guest. Sign in with Apple if you want an account."
        )
    }

    static func failureMessage(action: String, error: Error) -> String {
        "Could not \(action). \(error.localizedDescription) Nothing else was changed."
    }
}
