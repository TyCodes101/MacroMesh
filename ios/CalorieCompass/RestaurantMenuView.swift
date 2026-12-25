// RestaurantMenuView.swift
// Restaurant mode: snap or pick a menu photo, see dishes ranked by how well they fit what's left today,
// and tap one to send it to the normal meal review. Self-contained on purpose: it only uses shared
// design tokens (MacroMeshTheme, AppCard, CTA styles) so the redesign can restyle it in one place.
import PhotosUI
import SwiftUI
import UIKit

// MARK: - API models

struct MenuScanRequest: Encodable {
    let imageBase64: String
    let mimeType: String
    let restaurantHint: String?
}

struct MenuMacroBudget: Codable, Equatable {
    let calories: Double
    let protein: Double
    let carbs: Double
    let fat: Double
}

struct RankedMenuDish: Codable, Identifiable, Equatable {
    let id: String
    let name: String
    let description: String?
    let section: String?
    let calories: Double
    let protein: Double
    let carbs: Double
    let fat: Double
    let caloriesLow: Double
    let caloriesHigh: Double
    let source: String
    let sourceLabel: String
    let confidence: String
    let confidenceLabel: String
    let portion: String?
    let rank: Int
    let fit: String
    let fitLabel: String
    let reason: String
    let reviewItem: MealRequestItem

    var isOfficial: Bool { source == "official" }

    /// Estimates show a range, verified numbers show one value. Never more precise than the data.
    var calorieText: String {
        if isOfficial || caloriesLow >= caloriesHigh { return "\(Int(calories.rounded())) cal" }
        return "\(Int(caloriesLow.rounded()))–\(Int(caloriesHigh.rounded())) cal"
    }

    var macroText: String {
        let prefix = isOfficial ? "" : "~"
        return "\(prefix)\(Int(protein.rounded())) g protein, \(prefix)\(Int(carbs.rounded())) g carbs, \(prefix)\(Int(fat.rounded())) g fat"
    }
}

struct MenuScanResponse: Codable, Equatable {
    let restaurant: String?
    let matchedChain: String?
    let remaining: MenuMacroBudget?
    let dishes: [RankedMenuDish]
    let notice: String
}

// MARK: - Image preparation

enum MenuPhotoEncoder {
    static let maxLongEdge: CGFloat = 1600
    static let jpegQuality: CGFloat = 0.7

    /// Downsizes so dish names stay readable while the upload stays small. Nothing is written to disk.
    static func base64JPEG(from image: UIImage) -> String? {
        let longEdge = max(image.size.width, image.size.height)
        let scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1
        let target = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let resized = UIGraphicsImageRenderer(size: target, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: target))
        }
        return resized.jpegData(compressionQuality: jpegQuality)?.base64EncodedString()
    }
}

// MARK: - Screen

struct RestaurantMenuSheet: View {
    let onReview: (RankedMenuDish) -> Void

    @Environment(\.dismiss) private var dismiss
    @AppStorage(AIMealLoggingConsent.storageKey) private var aiConsent = AIMealLoggingConsent.undecided
    @State private var selectedItem: PhotosPickerItem?
    @State private var showCamera = false
    @State private var restaurantHint = ""
    @State private var isScanning = false
    @State private var errorMessage: String?
    @State private var result: MenuScanResponse?
    @State private var scanTask: Task<Void, Never>?

    static let photoDisclosure = "Your menu photo is sent to OpenAI to read the dishes. MacroMesh doesn't save it. Estimates are approximate, and you review each dish before it's logged."

    var body: some View {
        NavigationView {
            ScrollView {
                VStack(alignment: .leading, spacing: MacroMeshTheme.spacing) {
                    if !aiConsent.canSend {
                        consentCard
                    } else if isScanning {
                        scanningCard
                    } else if let result {
                        resultsSection(result)
                    } else {
                        captureCard
                    }
                    if let errorMessage {
                        errorCard(errorMessage)
                    }
                }
                .padding(MacroMeshTheme.spacing)
            }
            .background(MacroMeshTheme.background.ignoresSafeArea())
            .navigationTitle("Scan Menu")
            .navigationBarTitleDisplayMode(.inline)
            .keepsBarButtons()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") {
                        scanTask?.cancel()
                        dismiss()
                    }
                }
            }
        }
        .onChange(of: selectedItem) { _, item in
            loadPickedPhoto(item)
        }
        .fullScreenCover(isPresented: $showCamera) {
            MenuCameraPicker { image in
                showCamera = false
                if let image { scan(image) }
            }
            .ignoresSafeArea()
        }
        .onDisappear { scanTask?.cancel() }
    }

    private var consentCard: some View {
        AppCard {
            VStack(alignment: .leading, spacing: 12) {
                Text("Allow AI logging?")
                    .font(.mm(.headline))
                    .foregroundColor(MacroMeshTheme.text)
                Text(AIMealLoggingConsent.disclosure)
                    .font(.mm(.subheadline))
                    .foregroundColor(MacroMeshTheme.muted)
                Text(Self.photoDisclosure)
                    .font(.mm(.subheadline))
                    .foregroundColor(MacroMeshTheme.muted)
                Link("Privacy Policy", destination: AppConfig.privacyPolicyURL)
                    .font(.mm(.subheadline))
                Button("Allow AI logging") {
                    aiConsent = .granted
                    Telemetry.shared.record(.consent, ["granted": .flag(true)])
                }
                .buttonStyle(PrimaryCTAButtonStyle())
                Button("Not now") { dismiss() }
                    .buttonStyle(SecondaryCTAButtonStyle())
            }
        }
    }

    private var captureCard: some View {
        AppCard {
            VStack(alignment: .leading, spacing: 12) {
                Text("Take a photo of a menu to see which dishes fit your remaining calories and protein.")
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                TextField("Restaurant name (optional)", text: $restaurantHint)
                    .textFieldStyle(MacroMeshTextFieldStyle())
                    .textInputAutocapitalization(.words)
                    .submitLabel(.done)
                    .accessibilityLabel("Restaurant name, optional")
                if UIImagePickerController.isSourceTypeAvailable(.camera) {
                    Button {
                        errorMessage = nil
                        showCamera = true
                    } label: {
                        Text("Take a photo of the menu")
                    }
                    .buttonStyle(PrimaryCTAButtonStyle())
                }
                PhotosPicker(selection: $selectedItem, matching: .images, photoLibrary: .shared()) {
                    Text("Choose a photo")
                }
                .buttonStyle(SecondaryCTAButtonStyle())
                Text(Self.photoDisclosure)
                    .font(.mm(.footnote))
                    .foregroundColor(MacroMeshTheme.muted)
            }
        }
    }

    private var scanningCard: some View {
        AppCard {
            HStack(spacing: 12) {
                ProgressView()
                VStack(alignment: .leading, spacing: 2) {
                    Text("Reading the menu…")
                        .font(.mm(.headline))
                        .foregroundColor(MacroMeshTheme.text)
                    Text("This can take up to 40 seconds.")
                        .font(.mm(.footnote))
                        .foregroundColor(MacroMeshTheme.muted)
                }
            }
            .accessibilityElement(children: .combine)
        }
    }

    @ViewBuilder
    private func resultsSection(_ result: MenuScanResponse) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if let restaurant = result.restaurant {
                Text(restaurant)
                    .font(.mm(.headline))
                    .foregroundColor(MacroMeshTheme.text)
            }
            if let remaining = result.remaining {
                Text("\(Int(remaining.calories.rounded())) calories and \(Int(remaining.protein.rounded())) g protein left today")
                    .font(.mm(.subheadline))
                    .foregroundColor(MacroMeshTheme.muted)
            } else {
                Text("Sorted by protein per calorie. Set a calorie goal in Profile to sort by what fits.")
                    .font(.mm(.subheadline))
                    .foregroundColor(MacroMeshTheme.muted)
            }
        }
        ForEach(result.dishes) { dish in
            Button {
                onReview(dish)
            } label: {
                MenuDishRow(dish: dish)
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens meal review for this dish")
        }
        Text(result.notice)
            .font(.mm(.footnote))
            .foregroundColor(MacroMeshTheme.muted)
        Button("Scan another menu") {
            self.result = nil
            selectedItem = nil
        }
        .buttonStyle(SecondaryCTAButtonStyle())
    }

    private func errorCard(_ message: String) -> some View {
        NoticeBox {
            Label(message, systemImage: "exclamationmark.triangle.fill")
                .spoken(message)
                .font(.mm(.subheadline))
                .foregroundColor(MacroMeshTheme.text)
        }
    }

    private func loadPickedPhoto(_ item: PhotosPickerItem?) {
        guard let item else { return }
        errorMessage = nil
        Task {
            guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) else {
                await MainActor.run { errorMessage = "That photo couldn't be opened. Try another one." }
                return
            }
            await MainActor.run { scan(image) }
        }
    }

    private func scan(_ image: UIImage) {
        guard aiConsent.canSend else { return }
        guard let encoded = MenuPhotoEncoder.base64JPEG(from: image) else {
            errorMessage = "That photo couldn't be prepared. Try another one."
            return
        }
        isScanning = true
        errorMessage = nil
        let hint = restaurantHint.trimmingCharacters(in: .whitespacesAndNewlines)
        let request = MenuScanRequest(imageBase64: encoded, mimeType: "image/jpeg", restaurantHint: hint.isEmpty ? nil : String(hint.prefix(60)))
        scanTask = BackendService.scanMenu(request: request, consent: aiConsent) { response in
            DispatchQueue.main.async {
                isScanning = false
                switch response {
                case .success(let menu):
                    result = menu
                    UIAccessibility.post(notification: .announcement, argument: "Found \(menu.dishes.count) dishes")
                case .failure(let error):
                    errorMessage = (error as? LocalizedError)?.errorDescription ?? "Menu scan didn't work. Try again."
                }
            }
        }
    }
}

struct MenuDishRow: View {
    let dish: RankedMenuDish
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var assumedPortion: String? {
        dish.isOfficial ? nil : dish.portion.map { "Assumes \($0)" }
    }

    private var fitColor: Color {
        switch dish.fit {
        case "great", "good": return MacroMeshTheme.primary
        case "tight": return MacroMeshTheme.orange
        case "over": return MacroMeshTheme.muted
        default: return MacroMeshTheme.blue
        }
    }

    var body: some View {
        AppCard(padding: 14) {
            VStack(alignment: .leading, spacing: 8) {
                let stacked = dynamicTypeSize >= .xxLarge
                let layout = stacked ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4)) : AnyLayout(HStackLayout(spacing: 12))
                layout {
                    if !stacked { FoodIcon(name: dish.name) }
                    Text(dish.name)
                        .font(.mm(.headline))
                        .foregroundColor(MacroMeshTheme.text)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(dish.calorieText)
                        .font(.mm(.headline).monospacedDigit())
                        .foregroundColor(MacroMeshTheme.text)
                }
                HStack(spacing: 8) {
                    Text(dish.fitLabel)
                        .font(.mm(.caption, .bold))
                        .foregroundColor(fitColor)
                    Text(dish.confidenceLabel)
                        .font(.mm(.caption, .semibold))
                        .foregroundColor(MacroMeshTheme.muted)
                }
                Text(dish.reason)
                    .font(.mm(.subheadline))
                    .foregroundColor(MacroMeshTheme.muted)
                Text(dish.macroText)
                    .font(.mm(.caption).monospacedDigit())
                    .foregroundColor(MacroMeshTheme.muted)
                if let assumedPortion {
                    Text(assumedPortion)
                        .font(.mm(.caption))
                        .foregroundColor(MacroMeshTheme.muted)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(dish.name), \(dish.calorieText), \(dish.fitLabel), \(dish.confidenceLabel). \(dish.reason) \(dish.macroText.replacingOccurrences(of: "~", with: "about "))\(assumedPortion.map { ". \($0)" } ?? "")")
    }
}

// MARK: - Camera

struct MenuCameraPicker: UIViewControllerRepresentable {
    let onFinish: (UIImage?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onFinish: onFinish) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.cameraCaptureMode = .photo
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ uiViewController: UIImagePickerController, context: Context) {}

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onFinish: (UIImage?) -> Void
        init(onFinish: @escaping (UIImage?) -> Void) { self.onFinish = onFinish }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            onFinish(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onFinish(nil)
        }
    }
}
