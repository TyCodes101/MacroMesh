import AuthenticationServices
import SwiftUI

struct AccountSignInEntryPoint: View {
    let authSession: AuthSession
    let onSessionChanged: () -> Void
    private let authService = AppleAuthService()
    @Environment(\.colorScheme) private var colorScheme
    @State private var interactionState: AuthInteractionState = .idle
    @State private var showDeleteAccountConfirmation = false
    @State private var exportRequestID: UUID?
    @State private var exportToShare: PreparedAccountExport?

    private var accountContent: AccountManagementVisibility {
        AccountManagementContent.visibility(for: authSession)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let message = accountContent.message {
                Text(message)
                    .font(.mm(.footnote))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            }

            if authSession.isSignedIn {
                Button {
                    migrateGuestData()
                } label: {
                    Label("Move guest data to this account", systemImage: "arrow.triangle.2.circlepath")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(SecondaryCTAButtonStyle())
                .disabled(interactionState.isWorking)
                .accessibilityHint("Moves eligible guest meals, goals, and history into this signed-in account.")

                Button {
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
                .signInWithAppleButtonStyle(colorScheme == .dark ? .white : .black)
                // The button keeps the style it was made with, so make it again when the appearance changes.
                .id(colorScheme)
                .frame(height: 48)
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
                ProgressView("Signing in…")
                    .font(.mm(.caption))
            case .signingOut:
                ProgressView("Signing out…")
                    .font(.mm(.caption))
            case .migratingGuest:
                ProgressView("Moving guest data…")
                    .font(.mm(.caption))
            case .exportingAccount:
                if exportToShare == nil {
                    ProgressView("Preparing your export…")
                        .font(.mm(.caption))
                }
            case .deletingAccount:
                ProgressView("Deleting data…")
                    .font(.mm(.caption))
            case .success(let message):
                Text(message)
                    .spoken(message)
                    .font(.mm(.caption))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            case .error(let message):
                Text(message)
                    .spoken(message)
                    .font(.mm(.caption))
                    .foregroundStyle(MacroMeshTokens.destructive)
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
        let guestID = authSession.isGuest ? authSession.userId : nil
        authService.handleAppleAuthorizationResult(result) { serviceResult in
            DispatchQueue.main.async {
                switch serviceResult {
                case .success(.signedIn(let account)):
                    if let guestID, let accountID = account.userId {
                        UnsavedMealStore.shared.handOver(fromGuest: guestID, to: accountID)
                    }
                    Telemetry.shared.record(.appleSignIn)
                    interactionState = .success("Signed in.")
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
                    interactionState = .success("Signed out.")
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
                    // The account stays the same, so nothing else tells the other screens that meals arrived.
                    NotificationCenter.default.post(name: .macroMeshMealsDidChange, object: nil)
                    NotificationCenter.default.post(name: .macroMeshTargetsChanged, object: nil)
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
                    interactionState = .success(isGuest ? "Your guest data was deleted." : "Your account was deleted.")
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
    let message: String?
}

enum AccountManagementContent {
    static let deleteConfirmationTitle = "Delete account?"
    static let deleteConfirmationMessage = "This permanently deletes your MacroMesh account, profile, meal history, saved foods and weight entries."
    static let guestDeleteConfirmationMessage = "This permanently deletes the profile, meal history, saved foods and weight entries tied to this guest session."

    static func visibility(for session: AuthSession) -> AccountManagementVisibility {
        if session.isSignedIn {
            return AccountManagementVisibility(
                canUseAccountActions: true,
                message: nil
            )
        }

        return AccountManagementVisibility(
            canUseAccountActions: false,
            message: "Sign in with Apple to use your meals on another device."
        )
    }

    static func failureMessage(action: String, error: Error) -> String {
        "Could not \(action). \(error.localizedDescription) Nothing else was changed."
    }
}
