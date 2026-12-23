import SwiftUI

/// Drawings and matching words live in lib/food-icons/food-icons.json, which the web app reads too.
struct FoodIconSet: Decodable {
    struct Icon: Decodable {
        let tile: String
        /// The lowest point of the drawing on the grid, so it can stand on something.
        let base: Double
        let words: [String]
        let shapes: [Shape]
    }

    enum Shape: Decodable {
        case path(String, fill: String)
        case line(String, stroke: String, width: Double)
        case ellipse(CGRect, fill: String)
        case rect(CGRect, radius: Double, fill: String)

        init(from decoder: Decoder) throws {
            var values = try decoder.unkeyedContainer()
            let kind = try values.decode(String.self)
            func number() throws -> Double { try values.decode(Double.self) }
            switch kind {
            case "path":
                self = .path(try values.decode(String.self), fill: try values.decode(String.self))
            case "line":
                self = .line(try values.decode(String.self), stroke: try values.decode(String.self), width: try number())
            case "ellipse":
                let (x, y, rx, ry) = (try number(), try number(), try number(), try number())
                self = .ellipse(CGRect(x: x - rx, y: y - ry, width: rx * 2, height: ry * 2), fill: try values.decode(String.self))
            case "rect":
                let frame = CGRect(x: try number(), y: try number(), width: try number(), height: try number())
                self = .rect(frame, radius: try number(), fill: try values.decode(String.self))
            default:
                throw DecodingError.dataCorruptedError(in: values, debugDescription: "Unknown shape \(kind)")
            }
        }
    }

    let grid: Double
    let fallback: String
    let separators: [String]
    let icons: [String: Icon]

    static let shared: FoodIconSet = {
        guard let url = Bundle.main.url(forResource: "food-icons", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let set = try? JSONDecoder().decode(FoodIconSet.self, from: data) else {
            assertionFailure("food-icons.json is missing or unreadable")
            return FoodIconSet(grid: 40, fallback: "plate", separators: [], icons: [:])
        }
        return set
    }()
}

/// Picks a picture for the main food in a name. English puts the main food last ("banana bread", "milk chocolate"),
/// so the last match before "with", "and" or a comma wins. A name we don't recognize gets a plain plate.
struct FoodIconMatcher {
    static let shared = FoodIconMatcher(set: .shared)

    private static let longestPhrase = 4
    private let phrases: [String: String]
    private let separators: Set<String>
    private let fallback: String

    init(set: FoodIconSet) {
        var phrases: [String: String] = [:]
        for (icon, details) in set.icons {
            for word in details.words { phrases[Self.tokens(word).joined(separator: " ")] = icon }
        }
        self.phrases = phrases
        separators = Set(set.separators)
        fallback = set.fallback
    }

    func icon(for name: String) -> String {
        let tokens = Self.tokens(name)
        var match = fallback
        var index = 0
        while index < tokens.count {
            var length = min(Self.longestPhrase, tokens.count - index)
            while length > 0, phrases[tokens[index..<index + length].joined(separator: " ")] == nil { length -= 1 }
            if length > 0 {
                match = phrases[tokens[index..<index + length].joined(separator: " ")] ?? fallback
                index += length
            } else {
                if separators.contains(tokens[index]), index > 0 { break }
                index += 1
            }
        }
        return match
    }

    /// One picture for each kind of food eaten, oldest first, for a shelf with room for `limit`.
    /// `foods` lists the newest first. Foods without a picture are left out unless nothing else was eaten.
    func shelf(for foods: [String], limit: Int = 7) -> [String] {
        var icons: [String] = []
        for food in foods {
            let match = icon(for: food)
            if !icons.contains(match) { icons.append(match) }
        }
        let drawn = icons.filter { $0 != fallback }
        return (drawn.isEmpty ? icons : drawn).prefix(limit).reversed()
    }

    private static func tokens(_ name: String) -> [String] {
        var tokens: [String] = []
        var word = ""
        func endWord() {
            if !word.isEmpty { tokens.append(word) }
            word = ""
        }
        let plain = name.folding(options: .diacriticInsensitive, locale: Locale(identifier: "en_US")).lowercased()
        for character in plain where !"'’.®™".contains(character) {
            if character.isASCII, character.isLetter || character.isNumber {
                word.append(character)
            } else {
                endWord()
                if character == "&" || character == "," { tokens.append(String(character)) }
            }
        }
        endWord()
        return tokens
    }
}

/// Reads the small part of SVG path syntax the icons use: absolute M, L, Q, C and Z.
enum SVGPath {
    static func path(_ text: String) -> Path {
        var path = Path()
        let parts = text.replacingOccurrences(of: ",", with: " ")
            .replacingOccurrences(of: "([MLQCZ])", with: " $1 ", options: .regularExpression)
            .split(separator: " ")
        var command: Substring = ""
        var numbers: [Double] = []
        for part in parts {
            guard let number = Double(part) else {
                command = part
                numbers = []
                if part == "Z" { path.closeSubpath() }
                continue
            }
            numbers.append(number)
            func point(_ index: Int) -> CGPoint { CGPoint(x: numbers[index * 2], y: numbers[index * 2 + 1]) }
            switch (command, numbers.count) {
            case ("M", 2): path.move(to: point(0))
            case ("L", 2): path.addLine(to: point(0))
            case ("Q", 4): path.addQuadCurve(to: point(1), control: point(0))
            case ("C", 6): path.addCurve(to: point(2), control1: point(0), control2: point(1))
            default: continue
            }
            numbers = []
        }
        return path
    }
}

/// A drawn food on its tinted tile. Decoration only: the food's name is always next to it.
struct FoodIcon: View {
    let name: String
    var size: CGFloat = 48
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let set = FoodIconSet.shared
        let icon = set.icons[FoodIconMatcher.shared.icon(for: name)]
        Canvas { context, canvas in
            guard let icon else { return }
            context.scaleBy(x: canvas.width / set.grid, y: canvas.height / set.grid)
            icon.draw(in: context)
        }
        .frame(width: size * 0.8, height: size * 0.8)
        .frame(width: size, height: size)
        .background(
            Color(hex: icon?.tile ?? "#E9ECF2").opacity(colorScheme == .dark ? 0.16 : 1),
            in: RoundedRectangle(cornerRadius: size * 0.29, style: .continuous)
        )
        .accessibilityHidden(true)
    }
}

extension FoodIconSet.Icon {
    /// With `outline`, every shape is drawn as a white border that many units wide instead of in its own color.
    func draw(in context: GraphicsContext, outline: Double? = nil) {
        func paint(_ path: Path, _ fill: String) {
            context.fill(path, with: .color(outline == nil ? Color(hex: fill) : .white))
            if let outline {
                context.stroke(path, with: .color(.white), style: StrokeStyle(lineWidth: outline * 2, lineJoin: .round))
            }
        }
        for shape in shapes {
            switch shape {
            case .path(let text, let fill):
                paint(SVGPath.path(text), fill)
            case .line(let text, let stroke, let width):
                context.stroke(SVGPath.path(text), with: .color(outline == nil ? Color(hex: stroke) : .white),
                               style: StrokeStyle(lineWidth: width + (outline ?? 0) * 2, lineCap: .round, lineJoin: .round))
            case .ellipse(let frame, let fill):
                paint(Path(ellipseIn: frame), fill)
            case .rect(let frame, let radius, let fill):
                paint(Path(roundedRect: frame, cornerRadius: radius), fill)
            }
        }
    }
}

/// Today's foods standing on a shelf, cut out like stickers. The board fills as the day's calories do.
/// Decoration only: the numbers are written above it.
struct PantryShelf: View {
    /// Newest first.
    let foods: [String]
    let progress: Double
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let size: CGFloat = 46
    private static let border = 1.7
    private static let emptyShelf = ["coffee", "bowl", "apple"]

    var body: some View {
        let icons = FoodIconMatcher.shared.shelf(for: foods)
        VStack(spacing: 0) {
            HStack(alignment: .bottom, spacing: icons.isEmpty ? 14 : 0) {
                ForEach(icons.isEmpty ? Self.emptyShelf : icons, id: \.self) { name in
                    sticker(name, ghost: icons.isEmpty)
                        .transition(.move(edge: .top).combined(with: .opacity))
                }
                Spacer(minLength: 0)
            }
            .frame(height: 58, alignment: .bottom)
            .opacity(icons.isEmpty ? 0.22 : 1)
            ProgressBar(progress: progress, color: .white, track: .white.opacity(0.26))
        }
        .animation(MacroMeshTokens.Motion.bouncy(reduceMotion: reduceMotion), value: icons)
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private func sticker(_ name: String, ghost: Bool) -> some View {
        let set = FoodIconSet.shared
        if let icon = set.icons[name] {
            Canvas { context, canvas in
                context.scaleBy(x: canvas.width / set.grid, y: canvas.height / set.grid)
                icon.draw(in: context, outline: Self.border)
                if !ghost { icon.draw(in: context) }
            }
            .frame(width: Self.size, height: Self.size)
            .padding(.bottom, -Self.size * (set.grid - icon.base - Self.border) / set.grid)
        }
    }
}

extension Color {
    init(hex: String) { self.init(uiColor: UIColor(hex: hex)) }
}

extension UIColor {
    convenience init(hex: String) {
        let value = UInt32(hex.dropFirst(), radix: 16) ?? 0
        self.init(red: CGFloat(value >> 16 & 0xFF) / 255, green: CGFloat(value >> 8 & 0xFF) / 255,
                  blue: CGFloat(value & 0xFF) / 255, alpha: 1)
    }
}
