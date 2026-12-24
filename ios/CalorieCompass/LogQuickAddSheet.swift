import SwiftUI

struct QuickAddSheet: View {
    let barcode: String?
    let onCreate: (MealRequestItem) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var calories = ""
    @State private var protein = ""
    @State private var carbs = ""
    @State private var fat = ""
    @State private var error: String?

    var body: some View {
        NavigationView {
            Form {
                Section {
                    LabeledField(title: "Calories", prompt: "Required", text: $calories, keyboard: .decimalPad, startsFocused: true)
                    LabeledField(title: "Protein (g)", prompt: "Optional", text: $protein, keyboard: .decimalPad)
                    LabeledField(title: "Carbs (g)", prompt: "Optional", text: $carbs, keyboard: .decimalPad)
                    LabeledField(title: "Fat (g)", prompt: "Optional", text: $fat, keyboard: .decimalPad)
                    LabeledField(title: "Name", prompt: "Optional", text: $name)
                }
                if let barcode, !barcode.isEmpty {
                    FormSection("Barcode") {
                        Text(barcode)
                            .font(.mm(.caption))
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                    }
                }
                if let error {
                    Text(error)
                        .spoken(error)
                        .font(.mm(.caption))
                        .foregroundStyle(MacroMeshTokens.warning)
                }
            }
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .logToolSheetChrome("Quick Add")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Review") {
                        guard let item = buildItem() else {
                            error = "Enter the calories. Macros can stay blank."
                            return
                        }
                        onCreate(item)
                        dismiss()
                    }
                }
            }
        }
    }

    private func buildItem() -> MealRequestItem? {
        guard let caloriesValue = Self.parseValue(calories),
              let proteinValue = Self.parseValue(protein, optional: true),
              let carbsValue = Self.parseValue(carbs, optional: true),
              let fatValue = Self.parseValue(fat, optional: true) else { return nil }
        return ManualQuickAddBuilder.build(
            name: name,
            calories: caloriesValue,
            protein: proteinValue,
            carbs: carbsValue,
            fat: fatValue,
            barcode: barcode
        )
    }

    static func parseValue(_ input: String, optional: Bool = false) -> Double? {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if optional && text.isEmpty { return 0 }
        return DecimalInput.parse(text)
    }
}

struct CustomFoodEditorSheet: View {
    let initialBarcode: String?
    let initialName: String?
    let onCreate: (FoodSearchResult) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var brand = ""
    @State private var barcode = ""
    @State private var servingQuantity = "1"
    @State private var servingUnit = "serving"
    @State private var calories = ""
    @State private var protein = ""
    @State private var carbs = ""
    @State private var fat = ""
    @State private var error: String?
    @State private var saving = false

    var body: some View {
        NavigationView {
            Form {
                Section {
                    LabeledField(title: "Name", prompt: "Required", text: $name)
                    LabeledField(title: "Brand", prompt: "Optional", text: $brand)
                    LabeledField(title: "Barcode", prompt: "Optional", text: $barcode, keyboard: .numberPad)
                }
                FormSection("One serving") {
                    LabeledField(title: "Amount", prompt: "Required", text: $servingQuantity, keyboard: .decimalPad)
                    LabeledField(title: "Unit", prompt: "Required", text: $servingUnit)
                    LabeledField(title: "Calories", prompt: "Required", text: $calories, keyboard: .decimalPad)
                    LabeledField(title: "Protein (g)", prompt: "Required", text: $protein, keyboard: .decimalPad)
                    LabeledField(title: "Carbs (g)", prompt: "Required", text: $carbs, keyboard: .decimalPad)
                    LabeledField(title: "Fat (g)", prompt: "Required", text: $fat, keyboard: .decimalPad)
                }
                if let error {
                    Text(error)
                        .spoken(error)
                        .font(.mm(.caption))
                        .foregroundStyle(MacroMeshTokens.warning)
                }
            }
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
            .logToolSheetChrome("Custom Food")
            .onAppear {
                if barcode.isEmpty {
                    barcode = initialBarcode ?? ""
                    name = initialName ?? ""
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "Saving…" : "Save", action: save)
                        .disabled(saving)
                }
            }
        }
    }

    private func save() {
        let cleanedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanedName.isEmpty else {
            error = "Enter a name for this food."
            return
        }
        guard let servingQuantityValue = DecimalInput.parse(servingQuantity), servingQuantityValue > 0 else {
            error = "Enter a serving amount above 0."
            return
        }
        // This food is remembered as yours, so a blank macro is asked for, not saved as 0.
        guard let caloriesValue = DecimalInput.parse(calories),
              let proteinValue = DecimalInput.parse(protein),
              let carbsValue = DecimalInput.parse(carbs),
              let fatValue = DecimalInput.parse(fat) else {
            error = "Enter calories, protein, carbs and fat. Use 0 if there is none."
            return
        }
        error = nil
        saving = true

        let cleanedBrand = brand.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanedBarcode = barcode.trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanedServingUnit = ServingUnitFormatter.clean(servingUnit)

        let request = CustomFoodRequest(
            name: cleanedName,
            brand: cleanedBrand.isEmpty ? nil : cleanedBrand,
            barcode: cleanedBarcode.isEmpty ? nil : cleanedBarcode,
            servingQuantity: servingQuantityValue,
            servingUnit: cleanedServingUnit,
            calories: caloriesValue,
            protein: proteinValue,
            carbs: carbsValue,
            fat: fatValue,
            fiber: 0,
            sugar: 0,
            sodium: 0
        )
        BackendService.createCustomFood(request: request) { result in
            DispatchQueue.main.async {
                saving = false
                switch result {
                case .success(let customFood):
                    onCreate(customFood)
                    dismiss()
                case .failure(let failure):
                    error = RetryCopy.nonDestructiveFailure(action: "save that custom food", error: failure)
                }
            }
        }
    }
}
