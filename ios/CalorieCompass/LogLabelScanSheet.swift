import PhotosUI
import SwiftUI
import UIKit

/// Scan a Nutrition Facts panel with the camera (or a photo), read it on the device, let the
/// person confirm or fix every number, and log it as a label-sourced item.
struct NutritionLabelSheet: View {
    let barcode: String?
    let onReview: (MealRequestItem) -> Void
    let onQuickAdd: () -> Void
    let onScanBarcode: (() -> Void)?

    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var phase: Phase = .start
    @State private var form = NutritionLabelForm()
    @State private var readStatus: ReadStatus?
    @State private var uncertainFields: Set<NutritionLabelField> = []
    @State private var labelImage: UIImage?
    @State private var showCamera = false
    @State private var selectedItem: PhotosPickerItem?
    @State private var showIssues = false
    @State private var confirmedMismatch = false
    @State private var saveForNextTime: Bool
    @State private var isSaving = false
    @State private var saveError: String?
    @FocusState private var focusedField: NutritionLabelField?

    init(
        barcode: String?,
        onReview: @escaping (MealRequestItem) -> Void,
        onQuickAdd: @escaping () -> Void,
        onScanBarcode: (() -> Void)? = nil
    ) {
        self.barcode = barcode
        self.onReview = onReview
        self.onQuickAdd = onQuickAdd
        self.onScanBarcode = onScanBarcode
        // When a barcode missed, saving the label is what makes the next scan instant.
        _saveForNextTime = State(initialValue: barcode != nil)
    }

    private enum Phase { case start, reading, form }
    private enum ReadStatus { case read, unreadable }

    private var issues: [NutritionLabelIssue] { form.issues }
    private var blockingIssues: [NutritionLabelIssue] { issues.filter { $0.severity == .blocking } }
    private var confirmIssue: NutritionLabelIssue? { issues.first { $0.severity == .confirm } }
    private var flaggedFields: Set<NutritionLabelField> {
        var fields: Set<NutritionLabelField> = showIssues ? Set(issues.compactMap(\.field)) : []
        fields.formUnion(uncertainFields)
        return fields
    }

    var body: some View {
        NavigationView {
            ScrollView {
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.md) {
                    if let barcode, !barcode.isEmpty {
                        barcodeMissBanner(barcode)
                    }
                    switch phase {
                    case .start: startContent
                    case .reading: readingContent
                    case .form: formContent
                    }
                }
                .padding(MacroMeshTokens.margin)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: selectedItem) { _, item in loadPhoto(item) }
            .fullScreenCover(isPresented: $showCamera) {
                NutritionLabelCameraScreen { image in
                    showCamera = false
                    if let image { read(image) }
                }
            }
            .logToolSheetChrome("Scan Label")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { focusedField = nil }
                }
            }
        }
    }

    // MARK: Start

    private var startContent: some View {
        VStack(alignment: .leading, spacing: MacroMeshTokens.Space.md) {
            VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
                Text("Snap the nutrition label")
                    .font(.mm(.title3, .bold))
                    .foregroundStyle(MacroMeshTokens.textPrimary)
                Text("MacroMesh reads serving size, calories, fat, carbs, fiber and protein. You check every number before it's logged.")
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            }

            if barcode == nil, let onScanBarcode, BarcodeCameraPermissionState.current != .unavailable {
                MMCard(padding: 14) {
                    HStack(spacing: MacroMeshTokens.Space.sm) {
                        Image(systemName: "barcode.viewfinder")
                            .font(.mm(.title3))
                            .foregroundStyle(MacroMeshTokens.accent)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Packaged food? Try the barcode first.")
                                .font(.mm(.subheadline, .semibold))
                                .foregroundStyle(MacroMeshTokens.textPrimary)
                            Text("It's one tap when we have it.")
                                .font(.mm(.caption))
                                .foregroundStyle(MacroMeshTokens.textSecondary)
                        }
                        Spacer(minLength: 0)
                        Button("Scan barcode", action: onScanBarcode)
                            .font(.mm(.subheadline, .semibold))
                            .frame(minHeight: 44)
                    }
                }
            }

            if NutritionLabelCameraSupport.hasCamera && !NutritionLabelCameraSupport.cameraDenied {
                Button {
                    showCamera = true
                } label: {
                    Label("Scan label with camera", systemImage: "camera.viewfinder")
                }
                .buttonStyle(LogToolButtonStyle.primary)
            } else if NutritionLabelCameraSupport.cameraDenied {
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xs) {
                    Text("Camera access is off for MacroMesh. Turn it on in Settings to scan labels, or choose a photo.")
                        .font(.mm(.footnote))
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                    Button("Open Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }
                    .buttonStyle(LogToolButtonStyle.secondary)
                }
            }

            PhotosPicker(selection: $selectedItem, matching: .images, photoLibrary: .shared()) {
                Label("Choose a photo", systemImage: "photo")
            }
            .buttonStyle(LogToolButtonStyle.secondary)

            Button("Type the numbers in instead") {
                phase = .form
                focusedField = .name
            }
            .buttonStyle(LogToolButtonStyle.secondary)

            privacyNote
        }
    }

    private var privacyNote: some View {
        Label("The photo is read on your iPhone. It's never uploaded or saved.", systemImage: "lock.fill")
            .font(.mm(.caption))
            .foregroundStyle(MacroMeshTokens.textSecondary)
    }

    private func barcodeMissBanner(_ barcode: String) -> some View {
        MMCard(padding: 14) {
            HStack(alignment: .top, spacing: MacroMeshTokens.Space.sm) {
                Image(systemName: "barcode")
                    .font(.mm(.headline))
                    .foregroundStyle(MacroMeshTokens.accent)
                Text("We don't have barcode \(barcode) yet. Snap the label and MacroMesh will remember it the next time you scan.")
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textPrimary)
            }
        }
    }

    // MARK: Reading

    private var readingContent: some View {
        VStack(alignment: .leading, spacing: MacroMeshTokens.Space.sm) {
            if let labelImage { labelPreview(labelImage) }
            HStack(spacing: MacroMeshTokens.Space.xs) {
                ProgressView()
                Text("Reading the label…")
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
            }
            .accessibilityElement(children: .combine)
        }
    }

    private func labelPreview(_ image: UIImage) -> some View {
        Image(uiImage: image)
            .resizable()
            .scaledToFit()
            .frame(maxWidth: .infinity, maxHeight: 220)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .accessibilityLabel("Photo of the nutrition label, for comparing with the numbers below")
    }

    // MARK: Form

    private var formContent: some View {
        VStack(alignment: .leading, spacing: MacroMeshTokens.Space.md) {
            if let labelImage { labelPreview(labelImage) }
            statusCard

            fieldGroup {
                textRow(.name, text: $form.name, prompt: "e.g. Chobani vanilla yogurt")
                Divider()
                textRow(.servingSize, text: $form.servingSize, prompt: "e.g. 2/3 cup (55 g)")
                Divider()
                numberRow(.servingWeight, text: $form.servingWeight, unit: form.servingIsMilliliters ? "mL" : "g", optional: true)
                Divider()
                numberRow(.servingsEaten, text: $form.servingsEaten, unit: "")
            }

            fieldGroup {
                Text("Per serving")
                    .font(.mm(.caption, .semibold))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .padding(.vertical, MacroMeshTokens.Space.xs)
                numberRow(.calories, text: $form.calories, unit: "kcal", emphasized: true)
                Divider()
                numberRow(.fat, text: $form.fat, unit: "g")
                Divider()
                numberRow(.saturatedFat, text: $form.saturatedFat, unit: "g", optional: true, indented: true)
                Divider()
                numberRow(.carbs, text: $form.carbs, unit: "g")
                Divider()
                numberRow(.fiber, text: $form.fiber, unit: "g", optional: true, indented: true)
                Divider()
                numberRow(.sugars, text: $form.sugars, unit: "g", optional: true, indented: true)
                if !form.addedSugars.isEmpty || flaggedFields.contains(.addedSugars) {
                    Divider()
                    numberRow(.addedSugars, text: $form.addedSugars, unit: "g", optional: true, indented: true)
                }
                if !form.sugarAlcohols.isEmpty || uncertainFields.contains(.sugarAlcohols) {
                    Divider()
                    numberRow(.sugarAlcohols, text: $form.sugarAlcohols, unit: "g", optional: true, indented: true)
                }
                Divider()
                numberRow(.protein, text: $form.protein, unit: "g")
                Divider()
                numberRow(.sodium, text: $form.sodium, unit: "mg", optional: true)
            }

            if let confirmIssue, blockingIssues.isEmpty {
                Toggle(isOn: $confirmedMismatch) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("These match the package")
                            .font(.mm(.subheadline, .semibold))
                        Text("Some labels (sugar alcohols, allulose, fiber) don't add up exactly.")
                            .font(.mm(.caption))
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                    }
                }
                .accessibilityHint(confirmIssue.message)
            }

            Toggle(isOn: $saveForNextTime) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Save for next time")
                        .font(.mm(.subheadline, .semibold))
                    Text(barcode == nil ? "Find it in search without scanning again." : "Scanning this barcode will find it next time.")
                        .font(.mm(.caption))
                        .foregroundStyle(MacroMeshTokens.textSecondary)
                }
            }

            if let saveError {
                Text(saveError)
                    .font(.mm(.footnote))
                    .foregroundStyle(MacroMeshTokens.destructive)
            }

            Button {
                review()
            } label: {
                if isSaving { ProgressView().tint(MacroMeshTokens.onAccent) } else { Text("Review and log") }
            }
            .buttonStyle(LogToolButtonStyle.primary)
            .disabled(isSaving)

            adaptiveRow {
                Button("Scan again") { restart() }
                    .buttonStyle(LogToolButtonStyle.secondary)
                Button("Quick Add instead") { onQuickAdd() }
                    .buttonStyle(LogToolButtonStyle.secondary)
            }
            privacyNote
        }
    }

    @ViewBuilder
    private var statusCard: some View {
        let visibleIssues = showIssues ? issues : []
        if readStatus == .unreadable {
            statusBox(
                icon: "exclamationmark.triangle.fill",
                tint: MacroMeshTokens.warning,
                title: "We couldn't read that label",
                lines: ["Try again with the whole panel in view, flat and in good light. Or type the numbers in below."]
            )
        } else if !visibleIssues.isEmpty {
            statusBox(
                icon: "exclamationmark.triangle.fill",
                tint: MacroMeshTokens.warning,
                title: blockingIssues.isEmpty ? "Double-check these numbers" : "Fix the highlighted fields",
                lines: visibleIssues.map(\.message)
            )
        } else if readStatus == .read {
            statusBox(
                icon: "checkmark.seal.fill",
                tint: MacroMeshTokens.verified,
                title: "Label read",
                lines: ["Compare each number with the package, add a name, then log it."]
            )
        }
    }

    private func statusBox(icon: String, tint: Color, title: String, lines: [String]) -> some View {
        MMCard(padding: 14) {
            HStack(alignment: .top, spacing: MacroMeshTokens.Space.sm) {
                Image(systemName: icon)
                    .foregroundStyle(tint)
                    .font(.mm(.headline))
                VStack(alignment: .leading, spacing: MacroMeshTokens.Space.xxs) {
                    Text(title)
                        .font(.mm(.subheadline, .bold))
                        .foregroundStyle(MacroMeshTokens.textPrimary)
                    ForEach(lines, id: \.self) { line in
                        Text(line)
                            .font(.mm(.footnote))
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func fieldGroup<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        MMCard(padding: 14) {
            VStack(alignment: .leading, spacing: 0) { content() }
        }
    }

    private func textRow(_ field: NutritionLabelField, text: Binding<String>, prompt: String) -> some View {
        let flagged = flaggedFields.contains(field)
        return VStack(alignment: .leading, spacing: 4) {
            Text(field.title)
                .font(.mm(.caption, .semibold))
                .foregroundStyle(flagged ? MacroMeshTokens.warning : MacroMeshTokens.textSecondary)
            TextField(field.title, text: text, prompt: Text(prompt).foregroundColor(MacroMeshTokens.textTertiary))
                .font(.mm(.body))
                .textInputAutocapitalization(field == .name ? .words : .never)
                .focused($focusedField, equals: field)
                .accessibilityLabel(field.title)
        }
        .padding(.vertical, 10)
    }

    private func numberRow(
        _ field: NutritionLabelField,
        text: Binding<String>,
        unit: String,
        optional: Bool = false,
        indented: Bool = false,
        emphasized: Bool = false
    ) -> some View {
        let flagged = flaggedFields.contains(field)
        return HStack(spacing: MacroMeshTokens.Space.xs) {
            if flagged {
                Image(systemName: "exclamationmark.circle.fill")
                    .foregroundStyle(MacroMeshTokens.warning)
                    .accessibilityHidden(true)
            }
            Text(field.title)
                .font(emphasized ? .mm(.headline) : (indented ? .mm(.subheadline) : .mm(.body)))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .padding(.leading, indented ? MacroMeshTokens.Space.md : 0)
            Spacer(minLength: MacroMeshTokens.Space.xs)
            TextField(optional ? "–" : "0", text: text)
                .keyboardType(.decimalPad)
                .multilineTextAlignment(.trailing)
                .font(.mm(emphasized ? .title3 : .body, emphasized ? .bold : .regular).monospacedDigit())
                .frame(maxWidth: 110)
                .focused($focusedField, equals: field)
                .accessibilityLabel(field.title + (unit.isEmpty ? "" : ", \(unit == "kcal" ? "calories" : unit == "g" ? "grams" : unit == "mg" ? "milligrams" : unit)"))
                .accessibilityHint(flagged ? "Check this number against the label" : "")
            if !unit.isEmpty {
                Text(unit)
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .frame(minWidth: 30, alignment: .leading)
            }
        }
        .frame(minHeight: 44)
        .padding(.vertical, 2)
        .background(flagged ? MacroMeshTokens.warning.opacity(0.08) : Color.clear)
    }

    private func adaptiveRow<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: MacroMeshTokens.Space.xs))
            : AnyLayout(HStackLayout(spacing: MacroMeshTokens.Space.xs))
        return layout { content() }
    }

    // MARK: Actions

    private func loadPhoto(_ item: PhotosPickerItem?) {
        guard let item else { return }
        Task {
            let data = try? await item.loadTransferable(type: Data.self)
            await MainActor.run {
                selectedItem = nil
                if let data, let image = UIImage(data: data) {
                    read(image)
                } else {
                    readStatus = .unreadable
                    phase = .form
                }
            }
        }
    }

    private func read(_ image: UIImage) {
        labelImage = image
        phase = .reading
        confirmedMismatch = false
        Task {
            let fragments = await NutritionLabelOCR.fragments(in: image)
            let reading = NutritionLabelParser.parse(fragments: fragments)
            await MainActor.run {
                if reading.looksLikeNutritionPanel {
                    form = NutritionLabelForm(reading: reading, name: form.name)
                    uncertainFields = reading.uncertainFields
                    readStatus = .read
                    // Show what still needs fixing straight away; the name is asked for last.
                    let panelProblems = form.values.map { values in
                        NutritionLabelValidator.issues(for: values).contains { issue in issue.field != .name }
                    } ?? true
                    showIssues = panelProblems
                } else {
                    readStatus = .unreadable
                    uncertainFields = []
                }
                phase = .form
                UIAccessibility.post(notification: .announcement, argument: readStatus == .read ? "Label read. Check the numbers." : "Couldn't read the label.")
            }
        }
    }

    private func restart() {
        labelImage = nil
        readStatus = nil
        uncertainFields = []
        showIssues = false
        confirmedMismatch = false
        saveError = nil
        form = NutritionLabelForm()
        phase = .start
    }

    private func review() {
        focusedField = nil
        saveError = nil
        showIssues = true
        guard let values = form.values else {
            focusedField = issues.first?.field
            return
        }
        let checks = NutritionLabelValidator.issues(for: values)
        if let blocking = checks.first(where: { $0.severity == .blocking }) {
            focusedField = blocking.field
            return
        }
        let mismatch = checks.contains { $0.severity == .confirm }
        guard !mismatch || confirmedMismatch else { return }

        let item = NutritionLabelLogBuilder.item(from: values, barcode: barcode, userConfirmedMismatch: mismatch)
        guard saveForNextTime else {
            onReview(item)
            dismiss()
            return
        }
        isSaving = true
        BackendService.createCustomFood(request: NutritionLabelLogBuilder.customFood(from: values, barcode: barcode)) { result in
            DispatchQueue.main.async {
                isSaving = false
                switch result {
                case .success:
                    onReview(item)
                    dismiss()
                case .failure:
                    saveError = "Couldn't save it for next time. Try again, or turn off Save for next time to log it now."
                }
            }
        }
    }
}
