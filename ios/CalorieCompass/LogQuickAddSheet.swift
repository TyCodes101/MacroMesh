import SwiftUI

struct QuickAddSheet: View {
    let barcode: String?
    let onCreate: (MealRequestItem) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var calories = ""
    @State private var protein = ""
    @State private var carbs = ""
    @State private var fat = ""
    @State private var error: String?

    var body: some View {
        NavigationView {
            Form {
                Section("Calories and macros") {
                    TextField(logTitle: "Calories required", text: $calories)
                        .keyboardType(.decimalPad)
                    TextField(logTitle: "Protein optional", text: $protein)
                        .keyboardType(.decimalPad)
                    TextField(logTitle: "Carbs optional", text: $carbs)
                        .keyboardType(.decimalPad)
                    TextField(logTitle: "Fat optional", text: $fat)
                        .keyboardType(.decimalPad)
                }
                if let barcode, !barcode.isEmpty {
                    Section("Barcode") {
                        Text(barcode)
                            .font(.caption)
                            .foregroundStyle(MacroMeshTokens.textSecondary)
                    }
                }
                if let error {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(MacroMeshTokens.warning)
                }
            }
            .scrollContentBackground(.hidden)
            .logToolSheetChrome("Quick Add")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Review") {
                        guard let item = buildItem() else {
                            error = "Enter non-negative numbers and at least calories."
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
        guard let value = Double(text), value.isFinite, value >= 0 else { return nil }
        return value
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

    var body: some View {
        NavigationView {
            Form {
                Section("Food") {
                    TextField(logTitle: "Name", text: $name)
                    TextField(logTitle: "Brand optional", text: $brand)
                    TextField(logTitle: "Barcode optional", text: $barcode)
                        .keyboardType(.numberPad)
                    TextField(logTitle: "Serving quantity", text: $servingQuantity)
                        .keyboardType(.decimalPad)
                    TextField(logTitle: "Serving unit", text: $servingUnit)
                }
                Section("Macros") {
                    TextField(logTitle: "Calories", text: $calories)
                        .keyboardType(.decimalPad)
                    TextField(logTitle: "Protein", text: $protein)
                        .keyboardType(.decimalPad)
                    TextField(logTitle: "Carbs", text: $carbs)
                        .keyboardType(.decimalPad)
                    TextField(logTitle: "Fat", text: $fat)
                        .keyboardType(.decimalPad)
                }
                if let error {
                    Text(error)
                        .font(.caption)
                        .foregroundStyle(MacroMeshTokens.warning)
                }
            }
            .scrollContentBackground(.hidden)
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
                    Button("Save") {
                        save()
                    }
                }
            }
        }
    }

    private func save() {
        let cleanedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanedName.isEmpty,
              let servingQuantityValue = Double(servingQuantity),
              let caloriesValue = Double(calories),
              let proteinValue = Double(protein),
              let carbsValue = Double(carbs),
              let fatValue = Double(fat),
              servingQuantityValue > 0,
              caloriesValue >= 0,
              proteinValue >= 0,
              carbsValue >= 0,
              fatValue >= 0 else {
            error = "Enter a name, serving, and non-negative macro values."
            return
        }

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
