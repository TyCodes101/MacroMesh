import CoreGraphics
import XCTest
@testable import CalorieCompass

/// Label text below is transcribed the way Vision returns it: one string per visual row, with the
/// daily-value column, footnotes and typical OCR slips (O for 0, l for 1, g read as 9) left in.
final class NutritionLabelParserTests: XCTestCase {

    // MARK: US 2020+ format

    private let cerealLabel = [
        "Nutrition Facts",
        "About 9 servings per container",
        "Serving size 1 1/2 cup (39g)",
        "Amount per serving",
        "Calories 140",
        "% Daily Value*",
        "Total Fat 2.5g 3%",
        "Saturated Fat 0.5g 3%",
        "Trans Fat 0g",
        "Cholesterol 0mg 0%",
        "Sodium 190mg 8%",
        "Total Carbohydrate 29g 11%",
        "Dietary Fiber 4g 14%",
        "Total Sugars 2g",
        "Includes 2g Added Sugars 4%",
        "Protein 5g",
        "Vitamin D 4mcg 20% Calcium 130mg 10%",
        "Iron 8.1mg 45% Potassium 250mg 6%",
        "*The % Daily Value (DV) tells you how much a nutrient in a serving of food contributes to a daily diet. 2,000 calories a day is used for general nutrition advice.",
    ]

    func testReadsEveryFieldOfAModernUSLabel() {
        let reading = NutritionLabelParser.parse(lines: cerealLabel)
        XCTAssertEqual(reading.servingSizeText, "1 1/2 cup (39 g)")
        XCTAssertEqual(reading.servingWeight, 39)
        XCTAssertFalse(reading.servingIsMilliliters)
        XCTAssertEqual(reading.servingsPerContainer, 9)
        XCTAssertEqual(reading.calories, 140)
        XCTAssertEqual(reading.totalFat, 2.5)
        XCTAssertEqual(reading.saturatedFat, 0.5)
        XCTAssertEqual(reading.transFat, 0)
        XCTAssertEqual(reading.cholesterolMg, 0)
        XCTAssertEqual(reading.sodiumMg, 190)
        XCTAssertEqual(reading.totalCarbs, 29)
        XCTAssertEqual(reading.fiber, 4)
        XCTAssertEqual(reading.totalSugars, 2)
        XCTAssertEqual(reading.addedSugars, 2)
        XCTAssertEqual(reading.protein, 5)
        XCTAssertTrue(reading.uncertainFields.isEmpty)
        XCTAssertTrue(reading.looksLikeNutritionPanel)
    }

    func testModernLabelPassesEveryCheck() throws {
        var form = NutritionLabelForm(reading: NutritionLabelParser.parse(lines: cerealLabel), name: "Cheerios")
        form.servingsEaten = "1"
        XCTAssertEqual(form.issues, [])
        XCTAssertNotNil(form.values)
    }

    func testGreekYogurtWithZeroFat() throws {
        let reading = NutritionLabelParser.parse(lines: [
            "Nutrition Facts",
            "1 serving per container",
            "Serving size 1 container (170g)",
            "Calories 90",
            "Total Fat 0g 0%",
            "Saturated Fat 0g 0%",
            "Trans Fat 0g",
            "Cholesterol 10mg 3%",
            "Sodium 65mg 3%",
            "Total Carbohydrate 5g 2%",
            "Dietary Fiber 0g 0%",
            "Total Sugars 5g",
            "Includes 0g Added Sugars 0%",
            "Protein 18g 36%",
        ])
        XCTAssertEqual(reading.servingWeight, 170)
        XCTAssertEqual(reading.servingsPerContainer, 1)
        XCTAssertEqual(reading.calories, 90)
        XCTAssertEqual(reading.totalFat, 0)
        XCTAssertEqual(reading.protein, 18)
        XCTAssertEqual(reading.addedSugars, 0)
        let form = NutritionLabelForm(reading: reading, name: "Greek yogurt")
        XCTAssertEqual(form.issues, [])
    }

    func testProteinBarWithSugarAlcoholsAndHighFiberPassesEnergyCheck() {
        let reading = NutritionLabelParser.parse(lines: [
            "Nutrition Facts",
            "12 servings per container",
            "Serving size 1 Bar (60g)",
            "Calories 190",
            "Total Fat 8g 10%",
            "Saturated Fat 3g 15%",
            "Sodium 220mg 10%",
            "Total Carbohydrate 22g 8%",
            "Dietary Fiber 14g 50%",
            "Total Sugars 1g",
            "Includes 0g Added Sugars 0%",
            "Sugar Alcohol 5g",
            "Protein 21g 42%",
        ])
        XCTAssertEqual(reading.sugarAlcohols, 5)
        XCTAssertEqual(reading.totalSugars, 1)
        XCTAssertEqual(reading.fiber, 14)
        let form = NutritionLabelForm(reading: reading, name: "Protein bar")
        XCTAssertEqual(form.issues, [])
    }

    func testCanOfSodaInMillilitres() {
        let reading = NutritionLabelParser.parse(lines: [
            "Nutrition Facts",
            "Serving Size 1 can (355 mL)",
            "Amount Per Serving",
            "Calories 140",
            "Total Fat 0g 0%",
            "Sodium 45mg 2%",
            "Total Carbohydrate 39g 14%",
            "Total Sugars 39g",
            "Includes 39g Added Sugars 78%",
            "Protein 0g",
        ])
        XCTAssertEqual(reading.servingWeight, 355)
        XCTAssertTrue(reading.servingIsMilliliters)
        XCTAssertEqual(reading.calories, 140)
        XCTAssertEqual(reading.addedSugars, 39)
        XCTAssertEqual(NutritionLabelForm(reading: reading, name: "Cola").issues, [])
    }

    // MARK: Other layouts

    func testOldFormatIgnoresCaloriesFromFat() {
        let reading = NutritionLabelParser.parse(lines: [
            "Nutrition Facts",
            "Serving Size 1 oz (28g/About 15 chips)",
            "Servings Per Container About 8",
            "Amount Per Serving",
            "Calories 160 Calories from Fat 90",
            "Total Fat 10g 15%",
            "Saturated Fat 1.5g 8%",
            "Sodium 170mg 7%",
            "Total Carbohydrate 15g 5%",
            "Dietary Fiber 1g 4%",
            "Sugars less than 1g",
            "Protein 2g",
        ])
        XCTAssertEqual(reading.calories, 160)
        XCTAssertEqual(reading.servingWeight, 28)
        XCTAssertEqual(reading.servingsPerContainer, 8)
        XCTAssertEqual(reading.totalFat, 10)
        XCTAssertEqual(reading.totalSugars, 0.5)
        XCTAssertEqual(NutritionLabelForm(reading: reading, name: "Potato chips").issues, [])
    }

    func testCanadianBilingualLabel() {
        let reading = NutritionLabelParser.parse(lines: [
            "Nutrition Facts",
            "Valeur nutritive",
            "Per 1 cup (250 mL) / pour 1 tasse (250 mL)",
            "Calories 110 % Daily Value* % valeur quotidienne*",
            "Fat / Lipides 0 g 0 %",
            "Saturated / saturés 0 g + Trans / trans 0 g 0 %",
            "Carbohydrate / Glucides 26 g",
            "Fibre / Fibres 0 g 0 %",
            "Sugars / Sucres 22 g 22 %",
            "Protein / Protéines 2 g",
            "Cholesterol / Cholestérol 0 mg",
            "Sodium 15 mg 1 %",
            "Potassium 450 mg 10 %",
        ])
        XCTAssertEqual(reading.servingSizeText, "1 cup (250 ml)")
        XCTAssertEqual(reading.servingWeight, 250)
        XCTAssertTrue(reading.servingIsMilliliters)
        XCTAssertEqual(reading.calories, 110)
        XCTAssertEqual(reading.totalFat, 0)
        XCTAssertEqual(reading.saturatedFat, 0)
        XCTAssertEqual(reading.totalCarbs, 26)
        XCTAssertEqual(reading.fiber, 0)
        XCTAssertEqual(reading.totalSugars, 22)
        XCTAssertEqual(reading.protein, 2)
        XCTAssertEqual(reading.sodiumMg, 15)
        XCTAssertEqual(NutritionLabelForm(reading: reading, name: "Orange juice").issues, [])
    }

    func testEuropeanPer100gLabelWithKilojoulesAndSalt() {
        let reading = NutritionLabelParser.parse(lines: [
            "Nutrition Information",
            "Typical values per 100g",
            "Energy 1046kJ / 250kcal",
            "Fat 12,5 g",
            "of which saturates 4,5 g",
            "Carbohydrate 30 g",
            "of which sugars 12 g",
            "Fibre 2,5 g",
            "Protein 5 g",
            "Salt 0,40 g",
        ])
        XCTAssertEqual(reading.calories, 250)
        XCTAssertEqual(reading.totalFat, 12.5)
        XCTAssertEqual(reading.saturatedFat, 4.5)
        XCTAssertEqual(reading.totalSugars, 12)
        XCTAssertEqual(reading.fiber, 2.5)
        XCTAssertEqual(reading.sodiumMg, 160)
        XCTAssertEqual(reading.servingSizeText, "100 g")
        XCTAssertEqual(reading.servingWeight, 100)
        XCTAssertEqual(NutritionLabelForm(reading: reading, name: "Biscuits").issues, [])
    }

    func testTwoColumnLabelUsesThePerServingColumn() {
        let reading = NutritionLabelParser.parse(lines: [
            "Nutrition Information",
            "Serving size 250 ml",
            "Per 100 ml Per serving (250 ml)",
            "Energy 185 kJ / 44 kcal 463 kJ / 110 kcal",
            "Fat 0 g 0 g",
            "of which saturates 0 g 0 g",
            "Carbohydrate 10 g 25 g",
            "of which sugars 10 g 25 g",
            "Protein 0.4 g 1 g",
            "Salt 0.02 g 0.05 g",
        ])
        XCTAssertEqual(reading.servingSizeText, "250 ml")
        XCTAssertEqual(reading.servingWeight, 250)
        XCTAssertEqual(reading.calories, 110)
        XCTAssertEqual(reading.totalCarbs, 25)
        XCTAssertEqual(reading.totalSugars, 25)
        XCTAssertEqual(reading.protein, 1)
        XCTAssertEqual(reading.sodiumMg, 20)
        XCTAssertEqual(NutritionLabelForm(reading: reading, name: "Juice").issues, [])
    }

    func testTwoColumnHeaderGivesTheServingWeight() {
        let reading = NutritionLabelParser.parse(lines: [
            "Typical values Per 100g Per 30g serving",
            "Energy 1590kJ / 378kcal 477kJ / 113kcal",
            "Fat 6.0g 1.8g",
            "Carbohydrate 66g 20g",
            "Fibre 8.0g 2.4g",
            "Protein 11g 3.3g",
        ])
        XCTAssertEqual(reading.servingWeight, 30)
        XCTAssertEqual(reading.calories, 113)
        XCTAssertEqual(reading.totalFat, 1.8)
        XCTAssertEqual(reading.protein, 3.3)
    }

    func testPer100OnlyNumbersAreNeverLoggedAsOnePrintedServing() {
        let reading = NutritionLabelParser.parse(lines: [
            "Serving size 250 ml",
            "Per 100 ml",
            "Energy 185 kJ / 44 kcal",
            "Fat 0 g",
            "Carbohydrate 10 g",
            "Protein 0.4 g",
        ])
        XCTAssertEqual(reading.calories, 44)
        XCTAssertEqual(reading.servingSizeText, "100 ml")
        XCTAssertEqual(reading.servingWeight, 100)
        XCTAssertTrue(reading.servingIsMilliliters)
    }

    func testCaloriesPrintedOnTheRowBelowTheWord() {
        let reading = NutritionLabelParser.parse(lines: [
            "Serving size 2/3 cup (55g)",
            "Amount per serving Calories",
            "230",
            "Total Fat 8g 10%",
            "Total Carbohydrate 37g 13%",
            "Protein 3g",
        ])
        XCTAssertEqual(reading.calories, 230)
        XCTAssertEqual(reading.servingSizeText, "2/3 cup (55 g)")
    }

    func testDualColumnLabelUsesThePerServingColumn() {
        let reading = NutritionLabelParser.parse(lines: [
            "Serving size 1 cup (240mL)",
            "Per serving Per container",
            "Calories 220 440",
            "Total Fat 5g 6% 10g 13%",
            "Total Carbohydrate 30g 11% 60g 22%",
            "Protein 14g 28g",
        ])
        XCTAssertEqual(reading.calories, 220)
        XCTAssertEqual(reading.totalFat, 5)
        XCTAssertEqual(reading.totalCarbs, 30)
        XCTAssertEqual(reading.protein, 14)
    }

    func testFootnoteNeverBecomesTheCalorieCount() {
        let reading = NutritionLabelParser.parse(lines: [
            "2,000 calories a day is used for general nutrition advice.",
            "Total Fat 8g",
            "Protein 3g",
        ])
        XCTAssertNil(reading.calories)
    }

    // MARK: Labels from other countries and other layouts

    func testReadsForeignTwoColumnAndSideBySideLabels() {
        typealias Expected = [KeyPath<NutritionLabelReading, Double?>: Double]
        let labels: [(name: String, lines: [String], expected: Expected)] = [
            ("spanish 100g", [
                "Información nutricional",
                "Valores medios por 100 g",
                "Valor energético 1046 kJ / 250 kcal",
                "Grasas 12,5 g",
                "de las cuales saturadas 4,5 g",
                "Hidratos de carbono 30 g",
                "de los cuales azúcares 12 g",
                "Fibra alimentaria 2,5 g",
                "Proteínas 5 g",
                "Sal 0,40 g",
            ], [\.calories: 250, \.totalFat: 12.5, \.saturatedFat: 4.5, \.totalCarbs: 30, \.totalSugars: 12, \.fiber: 2.5, \.protein: 5, \.sodiumMg: 160, \.servingWeight: 100]),
            ("mexican", [
                "Declaración nutrimental",
                "Tamaño de la porción: 1 pieza (30 g)",
                "Porciones por envase: 8",
                "Contenido energético 140 kcal (586 kJ)",
                "Proteínas 2 g",
                "Grasas totales 6 g",
                "Grasas saturadas 2,5 g",
                "Grasas trans 0 mg",
                "Hidratos de carbono disponibles 20 g",
                "Azúcares 9 g",
                "Azúcares añadidos 8 g",
                "Fibra dietética 1 g",
                "Sodio 95 mg",
            ], [\.servingWeight: 30, \.calories: 140, \.totalFat: 6, \.saturatedFat: 2.5, \.totalCarbs: 20, \.totalSugars: 9, \.addedSugars: 8, \.fiber: 1, \.protein: 2, \.sodiumMg: 95, \.servingsPerContainer: 8]),
            ("german 100g", [
                "Nährwerte",
                "Durchschnittliche Nährwerte pro 100 g",
                "Brennwert 2252 kJ / 539 kcal",
                "Fett 30,9 g",
                "davon gesättigte Fettsäuren 10,6 g",
                "Kohlenhydrate 57,5 g",
                "davon Zucker 56,3 g",
                "Eiweiß 6,3 g",
                "Salz 0,107 g",
            ], [\.calories: 539, \.totalFat: 30.9, \.saturatedFat: 10.6, \.totalCarbs: 57.5, \.totalSugars: 56.3, \.protein: 6.3, \.sodiumMg: 43, \.servingWeight: 100]),
            ("german two col", [
                "Nährwerte pro 100 g pro Portion (15 g)",
                "Energie 2252 kJ / 539 kcal 338 kJ / 81 kcal",
                "Fett 30,9 g 4,6 g",
                "davon gesättigte Fettsäuren 10,6 g 1,6 g",
                "Kohlenhydrate 57,5 g 8,6 g",
                "davon Zucker 56,3 g 8,4 g",
                "Eiweiß 6,3 g 0,9 g",
                "Salz 0,107 g 0,016 g",
            ], [\.servingWeight: 15, \.calories: 81, \.totalFat: 4.6, \.saturatedFat: 1.6, \.totalCarbs: 8.6, \.totalSugars: 8.4, \.protein: 0.9, \.sodiumMg: 6]),
            ("french 100g", [
                "Valeurs nutritionnelles moyennes pour 100 g",
                "Énergie 1046 kJ / 250 kcal",
                "Matières grasses 12,5 g",
                "dont acides gras saturés 4,5 g",
                "Glucides 30 g",
                "dont sucres 12 g",
                "Fibres alimentaires 2,5 g",
                "Protéines 5 g",
                "Sel 0,40 g",
            ], [\.calories: 250, \.totalFat: 12.5, \.saturatedFat: 4.5, \.totalCarbs: 30, \.totalSugars: 12, \.fiber: 2.5, \.protein: 5, \.sodiumMg: 160, \.servingWeight: 100]),
            ("italian 100g", [
                "Dichiarazione nutrizionale",
                "Valori medi per 100 g",
                "Energia 1500 kJ / 355 kcal",
                "Grassi 1,5 g",
                "di cui acidi grassi saturi 0,3 g",
                "Carboidrati 71 g",
                "di cui zuccheri 3,5 g",
                "Fibre 3 g",
                "Proteine 13 g",
                "Sale 0,01 g",
            ], [\.calories: 355, \.totalFat: 1.5, \.saturatedFat: 0.3, \.totalCarbs: 71, \.totalSugars: 3.5, \.fiber: 3, \.protein: 13, \.sodiumMg: 4, \.servingWeight: 100]),
            ("portuguese", [
                "Informação nutricional por 100 ml",
                "Energia 194 kJ / 46 kcal",
                "Lípidos 1,6 g",
                "dos quais saturados 1 g",
                "Hidratos de carbono 4,8 g",
                "dos quais açúcares 4,8 g",
                "Proteínas 3,3 g",
                "Sal 0,1 g",
            ], [\.calories: 46, \.totalFat: 1.6, \.saturatedFat: 1, \.totalCarbs: 4.8, \.totalSugars: 4.8, \.protein: 3.3, \.sodiumMg: 40, \.servingWeight: 100]),
            ("dutch", [
                "Voedingswaarde per 100 g",
                "Energie 1046 kJ / 250 kcal",
                "Vetten 12,5 g",
                "waarvan verzadigd 4,5 g",
                "Koolhydraten 30 g",
                "waarvan suikers 12 g",
                "Vezels 2,5 g",
                "Eiwitten 5 g",
                "Zout 0,40 g",
            ], [\.calories: 250, \.totalFat: 12.5, \.saturatedFat: 4.5, \.totalCarbs: 30, \.totalSugars: 12, \.fiber: 2.5, \.protein: 5, \.sodiumMg: 160, \.servingWeight: 100]),
            ("multilingual eu", [
                "Nährwerte / Nutrition / Valeurs nutritionnelles 100 g",
                "Energie / Energy / Énergie 1046 kJ / 250 kcal",
                "Fett / Fat / Matières grasses 12,5 g",
                "davon gesättigte Fettsäuren / of which saturates 4,5 g",
                "Kohlenhydrate / Carbohydrate / Glucides 30 g",
                "davon Zucker / of which sugars / dont sucres 12 g",
                "Eiweiß / Protein / Protéines 5 g",
                "Salz / Salt / Sel 0,40 g",
            ], [\.calories: 250, \.totalFat: 12.5, \.saturatedFat: 4.5, \.totalCarbs: 30, \.totalSugars: 12, \.protein: 5, \.sodiumMg: 160, \.servingWeight: 100]),
            ("UK split energy", [
                "Typical values Per 100g Per 30g",
                "Energy 1590kJ 477kJ",
                "378kcal 113kcal",
                "Fat 6.0g 1.8g",
                "of which saturates 1.0g 0.3g",
                "Carbohydrate 66g 20g",
                "of which sugars 20g 6.0g",
                "Fibre 8.0g 2.4g",
                "Protein 11g 3.3g",
                "Salt 0.75g 0.23g",
            ], [\.servingWeight: 30, \.calories: 113, \.totalFat: 1.8, \.saturatedFat: 0.3, \.totalCarbs: 20, \.totalSugars: 6, \.fiber: 2.4, \.protein: 3.3, \.sodiumMg: 92]),
            ("UK % RI cols", [
                "Nutrition Typical values per 100g per biscuit (14.8g) %RI",
                "Energy 2030kJ 300kJ",
                "485kcal 71kcal 4%",
                "Fat 22g 3.3g 5%",
                "of which saturates 10g 1.6g 8%",
                "Carbohydrate 63g 9.3g 4%",
                "of which sugars 29g 4.3g 5%",
                "Protein 6.6g 1.0g 2%",
                "Salt 1.0g 0.15g 2%",
            ], [\.servingWeight: 14.8, \.calories: 71, \.totalFat: 3.3, \.saturatedFat: 1.6, \.totalCarbs: 9.3, \.totalSugars: 4.3, \.protein: 1, \.sodiumMg: 60]),
            ("two header rows", [
                "Typical values",
                "Per 100g",
                "Per serving (40g)",
                "Energy 1500kJ / 355kcal 600kJ / 142kcal",
                "Fat 8g 3.2g",
                "Carbohydrate 58g 23g",
                "Protein 11g 4.4g",
            ], [\.servingWeight: 40, \.calories: 142, \.totalFat: 3.2, \.totalCarbs: 23, \.protein: 4.4]),
            ("per serving first", [
                "Per 40g serving Per 100g",
                "Energy 600kJ / 142kcal 1500kJ / 355kcal",
                "Fat 3.2g 8g",
                "Carbohydrate 23g 58g",
                "Protein 4.4g 11g",
            ], [\.servingWeight: 40, \.calories: 142, \.totalFat: 3.2, \.totalCarbs: 23, \.protein: 4.4]),
            ("aus cols", [
                "Nutrition Information",
                "Servings per package: 5",
                "Serving size: 40g",
                "Avg Qty per Serving Avg Qty per 100g",
                "Energy 640kJ 1600kJ",
                "(153Cal) (382Cal)",
                "Protein 4.0g 10.0g",
                "Fat, total 2.4g 6.0g",
                "- saturated 0.4g 1.0g",
                "Carbohydrate 26.8g 67.0g",
                "- sugars 8.0g 20.0g",
                "Sodium 80mg 200mg",
            ], [\.servingWeight: 40, \.servingsPerContainer: 5, \.calories: 153, \.protein: 4, \.totalFat: 2.4, \.saturatedFat: 0.4, \.totalCarbs: 26.8, \.totalSugars: 8, \.sodiumMg: 80]),
            ("eu 3 decimals", [
                "pro 100 g",
                "Energie 200 kJ / 47 kcal",
                "Fett 0,125 g",
                "Kohlenhydrate 11,250 g",
                "Eiweiß 0,700 g",
                "Salz 0,003 g",
            ], [\.calories: 47, \.totalFat: 0.125, \.totalCarbs: 11.25, \.protein: 0.7, \.sodiumMg: 1, \.servingWeight: 100]),
            ("fraction servings", [
                "Nutrition Facts",
                "About 2 1/2 servings per container",
                "Serving size 1/2 cup (130g)",
                "Calories 110",
                "Total Fat 0.5g",
                "Total Carbohydrate 20g",
                "Protein 7g",
            ], [\.servingsPerContainer: 2.5, \.servingWeight: 130, \.calories: 110, \.totalFat: 0.5, \.totalCarbs: 20, \.protein: 7]),
            ("name row then value row", [
                "Serving size 1 bar (40g)",
                "Calories",
                "150",
                "Total Fat",
                "5g",
                "Total Carbohydrate",
                "22g",
                "Protein",
                "4g",
            ], [\.servingWeight: 40, \.calories: 150, \.totalFat: 5, \.totalCarbs: 22, \.protein: 4]),
            ("not a source", [
                "Serving size 1 can (355mL)",
                "Calories 0",
                "Total Fat 0g 0%",
                "Sodium 40mg 2%",
                "Total Carbohydrate 0g 0%",
                "Protein 0g",
                "Not a significant source of saturated fat, trans fat, cholesterol, dietary fiber, total sugars, added sugars",
            ], [\.servingWeight: 355, \.calories: 0, \.totalFat: 0, \.totalCarbs: 0, \.protein: 0, \.sodiumMg: 40]),
            ("ingredients first", [
                "Ingredients: Milk chocolate (sugar, cocoa butter, 4% milk fat), 12 g protein per bar",
                "Serving size 1 bar (50g)",
                "Calories 200",
                "Total Fat 8g",
                "Total Carbohydrate 20g",
                "Protein 15g",
            ], [\.servingWeight: 50, \.calories: 200, \.totalFat: 8, \.totalCarbs: 20, \.protein: 15]),
            ("front claim", [
                "20g Protein 1g Sugar 190 Calories",
                "Serving size 1 bar (60g)",
                "Calories 190",
                "Total Fat 7g",
                "Total Carbohydrate 23g",
                "Dietary Fiber 13g",
                "Total Sugars 1g",
                "Protein 20g",
            ], [\.servingWeight: 60, \.calories: 190, \.totalFat: 7, \.totalCarbs: 23, \.fiber: 13, \.totalSugars: 1, \.protein: 20]),
            ("horizontal label", [
                "Nutrition Facts 2 servings per container Serving size 1 bar (21g)",
                "Amount/serving % DV Amount/serving % DV",
                "Calories 90",
                "Total Fat 3g 4% Total Carb. 15g 5%",
                "Sat. Fat 1g 5% Fiber 1g 4%",
                "Trans Fat 0g Total Sugars 7g",
                "Cholest. 0mg 0% Incl. 7g Added Sugars 14%",
                "Sodium 55mg 2% Protein 1g",
            ], [\.servingsPerContainer: 2, \.servingWeight: 21, \.calories: 90, \.totalFat: 3, \.totalCarbs: 15, \.saturatedFat: 1, \.fiber: 1, \.totalSugars: 7, \.addedSugars: 7, \.sodiumMg: 55, \.protein: 1]),
            ("canadian french first", [
                "Valeur nutritive",
                "pour 1 barre (40 g) / Per 1 bar (40 g)",
                "Calories 170",
                "Lipides / Fat 6 g",
                "Glucides / Carbohydrate 25 g",
                "Protéines / Protein 4 g",
            ], [\.servingWeight: 40, \.calories: 170, \.totalFat: 6, \.totalCarbs: 25, \.protein: 4]),
            ("less than latin", [
                "por 100 g",
                "Energía 100 kJ / 24 kcal",
                "Grasas < 0,5 g",
                "Hidratos de carbono 5 g",
                "Proteínas 0,6 g",
                "Sal < 0,01 g",
            ], [\.calories: 24, \.totalFat: 0.25, \.totalCarbs: 5, \.protein: 0.6, \.servingWeight: 100]),
            ("mono/poly", [
                "Serving size 2 Tbsp (32g)",
                "Calories 190",
                "Total Fat 16g 21%",
                "Saturated Fat 3g 15%",
                "Polyunsaturated Fat 4g",
                "Monounsaturated Fat 8g",
                "Total Carbohydrate 8g 3%",
                "Protein 7g",
            ], [\.servingWeight: 32, \.calories: 190, \.totalFat: 16, \.saturatedFat: 3, \.totalCarbs: 8, \.protein: 7]),
            ("spanish two col", [
                "Información nutricional por 100 g por porción (25 g)",
                "Valor energético 2000 kJ / 478 kcal 500 kJ / 120 kcal",
                "Grasas 24 g 6 g",
                "de las cuales saturadas 10 g 2,5 g",
                "Hidratos de carbono 60 g 15 g",
                "de los cuales azúcares 40 g 10 g",
                "Proteínas 6 g 1,5 g",
                "Sal 0,5 g 0,13 g",
            ], [\.servingWeight: 25, \.calories: 120, \.totalFat: 6, \.saturatedFat: 2.5, \.totalCarbs: 15, \.totalSugars: 10, \.protein: 1.5, \.sodiumMg: 52]),
            ("german ri foot", [
                "Nährwertinformation je 100 ml",
                "Brennwert 180 kJ (42 kcal)",
                "Fett 0 g",
                "Kohlenhydrate 10,6 g",
                "davon Zucker 10,6 g",
                "Eiweiß 0 g",
                "Salz 0 g",
                "Referenzmenge für einen durchschnittlichen Erwachsenen (8400 kJ/2000 kcal)",
            ], [\.calories: 42, \.totalFat: 0, \.totalCarbs: 10.6, \.totalSugars: 10.6, \.protein: 0, \.sodiumMg: 0, \.servingWeight: 100]),
            ("footnote only kcal", [
                "Per 100g",
                "Fat 3g",
                "Protein 4g",
                "Reference intake of an average adult (8400kJ/2000kcal)",
            ], [\.totalFat: 3, \.protein: 4]),
            ("mexican sellos", [
                "Tamaño de porción: 45 g",
                "Contenido energético por envase 900 kcal",
                "Contenido energético 225 kcal",
                "Proteínas 3 g",
                "Grasas totales 12 g",
                "Hidratos de carbono 26 g",
            ], [\.servingWeight: 45, \.protein: 3, \.totalFat: 12, \.totalCarbs: 26]),
            ("us fragments 2 col", [
                "Nutrition Facts",
                "Serv. size 1 pouch (28g), Servings: 1",
                "Amount per serving Calories 140",
                "Total Fat 8g (10% DV), Sat. Fat 1g (5% DV), Trans Fat 0g",
                "Cholest. 0mg (0% DV), Sodium 210mg (9% DV)",
                "Total Carb. 16g (6% DV), Fiber 1g (4% DV)",
                "Total Sugars 1g (Incl. 0g Added Sugars, 0% DV), Protein 2g",
            ], [\.servingWeight: 28, \.calories: 140, \.totalFat: 8, \.saturatedFat: 1, \.sodiumMg: 210, \.totalCarbs: 16, \.fiber: 1, \.totalSugars: 1, \.addedSugars: 0, \.protein: 2]),
            ("prepared twice", [
                "Per 100g as sold Per 100g as prepared",
                "Energy 1500kJ/355kcal 600kJ/142kcal",
                "Fat 2g 1g",
                "Carbohydrate 70g 28g",
                "Protein 12g 5g",
            ], [\.calories: 355, \.totalFat: 2, \.totalCarbs: 70, \.protein: 12, \.servingWeight: 100]),
            ("oat milk ca", [
                "Per 1 cup (250 mL)",
                "pour 1 tasse (250 mL)",
                "Calories 120",
                "Fat / Lipides 5 g 7 %",
                "Carbohydrate / Glucides 16 g",
                "Protein / Protéines 3 g",
                "Sodium 105 mg 5 %",
            ], [\.servingWeight: 250, \.calories: 120, \.totalFat: 5, \.totalCarbs: 16, \.protein: 3, \.sodiumMg: 105]),
            ("italian porzione", [
                "Valori nutrizionali medi per 100 g per porzione 30 g",
                "Energia 1640 kJ 390 kcal 492 kJ 117 kcal",
                "Grassi 8 g 2,4 g",
                "di cui acidi grassi saturi 1 g 0,3 g",
                "Carboidrati 68 g 20,4 g",
                "Proteine 9 g 2,7 g",
            ], [\.servingWeight: 30, \.calories: 117, \.totalFat: 2.4, \.saturatedFat: 0.3, \.totalCarbs: 20.4, \.protein: 2.7]),
            ("sodium in g eu", [
                "pour 100 g",
                "Énergie 100 kcal",
                "Lipides 1 g",
                "Glucides 20 g",
                "Protéines 2 g",
                "Sodium 0,4 g",
            ], [\.calories: 100, \.totalFat: 1, \.totalCarbs: 20, \.protein: 2, \.sodiumMg: 400, \.servingWeight: 100]),
        ]
        for label in labels {
            let reading = NutritionLabelParser.parse(lines: label.lines)
            for (path, expected) in label.expected {
                XCTAssertEqual(reading[keyPath: path] ?? -1, expected, accuracy: 0.01, "\(label.name) \(path)")
            }
        }
    }

    func testAnAdultReferenceIntakeIsNotTheCalorieCount() {
        let reading = NutritionLabelParser.parse(lines: [
            "Per 100g", "Fat 3g", "Protein 4g", "Reference intake of an average adult (8400kJ/2000kcal)",
        ])
        XCTAssertNil(reading.calories)
    }

    func testKilojoulesAloneBecomeCaloriesToCheck() {
        let reading = NutritionLabelParser.parse(lines: ["Per 100g", "Energy 1600kJ", "Fat 6g", "Carbohydrate 67g", "Protein 10g"])
        XCTAssertEqual(reading.calories, 382)
        XCTAssertTrue(reading.uncertainFields.contains(.calories))
    }

    func testADrinkIsSavedByTheMillilitre() {
        var drink = values(serving: "250 ml", weight: 250)
        drink.servingIsMilliliters = true
        let food = NutritionLabelLogBuilder.customFood(from: drink, barcode: nil)
        XCTAssertEqual(food.servingQuantity, 250)
        XCTAssertEqual(food.servingUnit, "ml")
    }

    // MARK: OCR slips

    func testRepairsCommonOCRConfusions() {
        let reading = NutritionLabelParser.parse(lines: [
            "Calories 120",
            "Total Fat 4.5g",
            "Trans Fat Og",
            "Dietary Fiber lg 4%",
            "Total Carbohydrate 17g",
            "Protein 1Og",
        ])
        XCTAssertEqual(reading.transFat, 0)
        XCTAssertEqual(reading.fiber, 1)
        XCTAssertEqual(reading.protein, 10)
    }

    func testUnitlessNumberIsFlaggedAndCaughtByEnergyCheck() throws {
        // "3g" read as "39": the number has no unit and the macros no longer match the calories.
        let lines = [
            "Calories 230",
            "Total Fat 8g 10%",
            "Total Carbohydrate 37g 13%",
            "Protein 39",
        ]
        let reading = NutritionLabelParser.parse(lines: ["Serving size 1 package"] + lines)
        XCTAssertEqual(reading.protein, 39)
        XCTAssertTrue(reading.uncertainFields.contains(.protein))
        let issues = NutritionLabelForm(reading: reading, name: "Crackers").issues
        XCTAssertTrue(issues.contains { $0.severity == .confirm && $0.field == .calories }, "\(issues)")

        // With the serving weight printed, the macros can't fit in 55 g at all: a hard stop.
        let weighed = NutritionLabelParser.parse(lines: ["Serving size 2/3 cup (55g)"] + lines)
        XCTAssertTrue(NutritionLabelForm(reading: weighed, name: "Crackers").issues.contains { $0.severity == .blocking })
    }

    func testMisreadCaloriesAreCaught() {
        var form = NutritionLabelForm(reading: NutritionLabelParser.parse(lines: cerealLabel), name: "Cheerios")
        form.calories = "740"
        XCTAssertTrue(form.issues.contains { $0.severity == .confirm })
    }

    func testDroppedDecimalPointIsCaught() {
        var form = NutritionLabelForm(reading: NutritionLabelParser.parse(lines: cerealLabel), name: "Cheerios")
        form.fat = "25"
        XCTAssertFalse(form.issues.isEmpty)
    }

    func testNonLabelTextIsNotAPanel() {
        let reading = NutritionLabelParser.parse(lines: [
            "Best before 12 2027",
            "Ingredients: whole grain oats, sugar, salt",
            "Made in USA",
        ])
        XCTAssertFalse(reading.looksLikeNutritionPanel)
    }

    // MARK: Layout

    func testGroupsSplitFragmentsIntoRows() {
        let fragments = [
            NutritionLabelTextFragment(text: "Protein", box: CGRect(x: 0.05, y: 0.285, width: 0.2, height: 0.03)),
            NutritionLabelTextFragment(text: "10%", box: CGRect(x: 0.80, y: 0.583, width: 0.1, height: 0.03)),
            NutritionLabelTextFragment(text: "Calories", box: CGRect(x: 0.05, y: 0.735, width: 0.3, height: 0.03)),
            NutritionLabelTextFragment(text: "8g", box: CGRect(x: 0.40, y: 0.59, width: 0.08, height: 0.03)),
            NutritionLabelTextFragment(text: "Total Fat", box: CGRect(x: 0.05, y: 0.585, width: 0.25, height: 0.03)),
            NutritionLabelTextFragment(text: "190", box: CGRect(x: 0.70, y: 0.718, width: 0.2, height: 0.06)),
            NutritionLabelTextFragment(text: "21g", box: CGRect(x: 0.35, y: 0.287, width: 0.08, height: 0.03)),
        ]
        XCTAssertEqual(NutritionLabelTextLayout.rows(from: fragments), ["Calories 190", "Total Fat 8g 10%", "Protein 21g"])
        let reading = NutritionLabelParser.parse(fragments: fragments)
        XCTAssertEqual(reading.calories, 190)
        XCTAssertEqual(reading.totalFat, 8)
        XCTAssertEqual(reading.protein, 21)
    }

    // MARK: Validation

    private func values(
        name: String = "Test food", serving: String = "1 bar (40g)", weight: Double? = 40, servings: Double = 1,
        calories: Double = 200, fat: Double = 9, carbs: Double = 24, fiber: Double = 3, sugars: Double = 10,
        sugarAlcohols: Double = 0, protein: Double = 6, sodium: Double = 120
    ) -> NutritionLabelValues {
        NutritionLabelValues(
            name: name, servingSizeText: serving, servingWeight: weight, servingsEaten: servings,
            calories: calories, fat: fat, saturatedFat: nil, carbs: carbs, fiber: fiber, sugars: sugars,
            addedSugars: nil, sugarAlcohols: sugarAlcohols, protein: protein, sodiumMg: sodium
        )
    }

    func testConsistentValuesHaveNoIssues() {
        XCTAssertEqual(NutritionLabelValidator.issues(for: values()), [])
    }

    func testMissingServingSizeAndNameBlock() {
        let issues = NutritionLabelValidator.issues(for: values(name: " ", serving: ""))
        XCTAssertTrue(issues.contains { $0.field == .name && $0.severity == .blocking })
        XCTAssertTrue(issues.contains { $0.field == .servingSize && $0.severity == .blocking })
    }

    func testPartsCannotExceedTheWhole() {
        XCTAssertTrue(NutritionLabelValidator.issues(for: values(fiber: 30)).contains { $0.field == .fiber })
        XCTAssertTrue(NutritionLabelValidator.issues(for: values(sugars: 40)).contains { $0.field == .sugars })
    }

    func testMacrosCannotOutweighTheServing() {
        let issues = NutritionLabelValidator.issues(for: values(weight: 20))
        XCTAssertTrue(issues.contains { $0.field == nil && $0.severity == .blocking })
    }

    func testImplausibleRangesBlock() {
        XCTAssertTrue(NutritionLabelValidator.issues(for: values(calories: 9000)).contains { $0.field == .calories && $0.severity == .blocking })
        XCTAssertTrue(NutritionLabelValidator.issues(for: values(sodium: 190000)).contains { $0.field == .sodium })
        XCTAssertTrue(NutritionLabelValidator.issues(for: values(servings: 0)).contains { $0.field == .servingsEaten })
    }

    func testEnergyMismatchAsksForConfirmationNotABlock() {
        let issues = NutritionLabelValidator.issues(for: values(calories: 400))
        XCTAssertEqual(issues.count, 1)
        XCTAssertEqual(issues.first?.severity, .confirm)
    }

    func testFormRequiresTheFourCoreNumbers() {
        var form = NutritionLabelForm()
        form.name = "Bar"
        form.servingSize = "1 bar"
        XCTAssertNil(form.values)
        XCTAssertEqual(Set(form.missingFields), [.calories, .fat, .carbs, .protein])
        form.calories = "abc"
        XCTAssertTrue(form.unreadableFields.contains(.calories))
    }

    func testEmptyServingsEatenIsReported() {
        var form = NutritionLabelForm(reading: NutritionLabelParser.parse(lines: cerealLabel), name: "Cheerios")
        form.servingsEaten = ""
        XCTAssertNil(form.values)
        XCTAssertTrue(form.issues.contains { $0.field == .servingsEaten && $0.severity == .blocking })
    }

    func testMisreadAddedSugarsBlockOnTheirOwnField() {
        var lines = cerealLabel
        lines[lines.firstIndex(of: "Includes 2g Added Sugars 4%")!] = "Includes 29 Added Sugars 4%"
        let form = NutritionLabelForm(reading: NutritionLabelParser.parse(lines: lines), name: "Cheerios")
        XCTAssertEqual(form.addedSugars, "29")
        XCTAssertTrue(form.issues.contains { $0.field == .addedSugars && $0.severity == .blocking })
    }

    func testFormAcceptsFractionsAndUnits() {
        XCTAssertEqual(NutritionLabelForm.parse("1/2"), 0.5)
        XCTAssertEqual(NutritionLabelForm.parse("8 g"), 8)
        XCTAssertEqual(NutritionLabelForm.parse("2,5"), 2.5)
        XCTAssertNil(NutritionLabelForm.parse(""))
    }

    // MARK: Log item

    func testBuildsALabelSourcedItemThatOutranksEstimates() throws {
        let item = NutritionLabelLogBuilder.item(from: values(servings: 1.5), barcode: "012345678905", userConfirmedMismatch: false)
        XCTAssertEqual(item.source_type, "GENERIC_REFERENCE")
        XCTAssertEqual(item.source_name, "User-provided nutrition label")
        XCTAssertEqual(item.is_trusted, true)
        XCTAssertEqual(item.confidence_label, "Verified")
        XCTAssertEqual(item.provider_used, "nutrition-label")
        XCTAssertEqual(item.used_ai_fallback, false)
        XCTAssertEqual(item.quantity, 1.5)
        XCTAssertEqual(item.unit, "serving")
        XCTAssertEqual(item.calories, 300)
        XCTAssertEqual(item.protein, 9)
        XCTAssertEqual(item.normalizedGrams, 60)
        let basis = try XCTUnwrap(item.nutrition_basis)
        XCTAssertEqual(basis.type, "per_serving")
        XCTAssertEqual(basis.provider_weight_grams, 40)
        XCTAssertEqual(basis.scale_factor, 1.5)
        XCTAssertEqual(basis.base_nutrition.calories, 200)
        XCTAssertTrue(item.notes?.contains("1 serving = 1 bar (40g)") == true)
        XCTAssertTrue(item.notes?.contains("012345678905") == true)
        XCTAssertEqual(FoodReportFields.rung(item), "barcode")
        XCTAssertEqual(FoodReportFields.label(item), "verified")
    }

    func testReviewCardCanRescaleALabelItemToGrams() throws {
        var meal = MealItem(from: NutritionLabelLogBuilder.item(from: values(), barcode: nil, userConfirmedMismatch: false))
        meal.applyServing(quantity: 20, unit: "g")
        XCTAssertEqual(meal.calories, 100)
        XCTAssertEqual(meal.unit, "g")
    }

    func testSavedCustomFoodIsOneServingTiedToTheBarcode() {
        let food = NutritionLabelLogBuilder.customFood(from: values(servings: 2), barcode: "012345678905")
        XCTAssertEqual(food.barcode, "012345678905")
        XCTAssertEqual(food.servingQuantity, 40)
        XCTAssertEqual(food.servingUnit, "g")
        XCTAssertEqual(food.calories, 200)
    }
}
