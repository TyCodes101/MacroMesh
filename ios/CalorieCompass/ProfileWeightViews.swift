import SwiftUI

struct WeightEntrySheet: View {
    let weightEntries: WeightEntriesResponse?
    let latestWeight: Double?
    let onSave: (Double) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var weightText: String
    @State private var weightError: String?
    @FocusState private var weightFocused: Bool

    init(weightEntries: WeightEntriesResponse?, latestWeight: Double?, onSave: @escaping (Double) -> Void) {
        self.weightEntries = weightEntries
        self.latestWeight = latestWeight
        self.onSave = onSave
        _weightText = State(initialValue: latestWeight.map { DecimalInput.text($0, places: 1) } ?? "")
    }

    var body: some View {
        NavigationView {
            MacroMeshScreen {
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        TextField("Weight in lbs", text: $weightText)
                            .keyboardType(.decimalPad)
                            .focused($weightFocused)
                            .onChange(of: weightFocused) { _, focused in
                                // Typing replaces last time's weight instead of adding digits to it.
                                guard focused else { return }
                                DispatchQueue.main.async {
                                    UIApplication.shared.sendAction(#selector(UIResponder.selectAll(_:)), to: nil, from: nil, for: nil)
                                }
                            }
                            .textFieldStyle(MacroMeshTextFieldStyle())
                            .accessibilityLabel("Weight in pounds")
                        if let lastText {
                            Text(lastText)
                                .font(.mm(.subheadline))
                                .foregroundStyle(MacroMeshTokens.textSecondary)
                        }
                        if let weightError {
                            Text(weightError)
                                .spoken(weightError)
                                .font(.mm(.footnote))
                                .foregroundStyle(MacroMeshTokens.warning)
                        }
                        Button("Save weight", action: save)
                            .buttonStyle(PrimaryCTAButtonStyle())
                    }
                    .padding(.horizontal, MacroMeshTokens.margin)
                    .padding(.top, 12)
                    .padding(.bottom, 28)
                }
            }
            .onAppear { weightFocused = true }
            .navigationTitle("Log weight")
            .navigationBarTitleDisplayMode(.inline)
            .keepsBarButtons()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }

    private var lastText: String? {
        guard let last = weightEntries?.entries.first, let date = DateParser.weighInDate(last.date) else { return nil }
        return "Last weigh-in: \(String(format: "%.1f", last.weightLbs)) lbs on \(date.formatted(.dateTime.month(.abbreviated).day()))"
    }

    private func save() {
        guard let weight = DecimalInput.parse(weightText), WeightChartSanitizer.validRange.contains(weight) else {
            weightError = "Enter a weight from 60 to 600 lbs."
            return
        }
        onSave(weight)
        dismiss()
    }
}
