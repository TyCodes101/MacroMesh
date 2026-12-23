import CoreText
import SwiftUI
import UIKit

/// The MacroMesh look: a plain page, hairlines between sections, one blue for actions and drawn food for color.
enum MacroMeshTokens {
    static let background = adaptive("#FFFFFF", dark: "#11131A")
    /// Fields, chips and quiet buttons.
    static let field = adaptive("#F2F4F8", dark: "#1E222C")
    static let textPrimary = adaptive("#1C2130", dark: "#F1F3F8")
    static let textSecondary = adaptive("#5F6474", dark: "#A6ACBB")
    static let line = adaptive("#E6E8EE", dark: "#2B303C")

    static let accentUIColor = dynamic("#1F47B8", dark: "#9DB7FF")
    static let accent = Color(uiColor: accentUIColor)
    static let onAccent = adaptive("#FFFFFF", dark: "#10162A")
    /// The accent at rest, such as the bars for days other than the selected one.
    static let accentQuiet = adaptive("#CFD6E8", dark: "#333D59")

    /// The blue Today opens on, with white on top of it in both modes.
    static let dayBand = adaptive("#1F47B8", dark: "#1B2F73")
    static let dayBandCaption = Color(hex: "#D9E2FA")

    static let protein = adaptive("#D5475C", dark: "#EC6B7E")
    static let carbs = adaptive("#D99A2B", dark: "#E9B04A")
    static let fat = adaptive("#6F9A52", dark: "#8DBB6E")
    static let calories = accent

    static let verified = accent
    static let estimated = adaptive("#8A5200", dark: "#F0B765")
    static let warning = estimated
    static let destructive = adaptive("#C3261D", dark: "#FF8A80")

    // Names older screens use for the same few colors.
    static let groupedBackground = background
    static let card = background
    static let cardSubtle = field
    static let surface = field
    static let border = line
    static let separator = line
    static let text = textPrimary
    static let muted = textSecondary
    static let readableSecondary = textSecondary
    static let textTertiary = textSecondary
    static let primary = accent
    static let primaryDark = accent
    static let blue = accent
    static let orange = estimated
    static let purple = adaptive("#5A4C9C", dark: "#A79BEA")

    static let radiusLarge: CGFloat = 16
    static let radiusMedium: CGFloat = 14
    static let radiusSmall: CGFloat = 10
    static let spacing = Space.md
    /// The left and right edge of every screen.
    static let margin: CGFloat = 20

    enum TypeStyle {
        static let title = Font.mm(.title2, .bold)
        static let headline = Font.mm(.headline)
        static let body = Font.mm(.body)
        static let callout = Font.mm(.callout)
        static let footnote = Font.mm(.footnote)
        static let caption = Font.mm(.caption)
        static let numeric = Font.mm(.body, .semibold).monospacedDigit()
    }

    enum Space {
        static let xxs: CGFloat = 4
        static let xs: CGFloat = 8
        static let sm: CGFloat = 12
        static let md: CGFloat = 16
        static let lg: CGFloat = 20
        static let xl: CGFloat = 24
        static let xxl: CGFloat = 32
        static let xxxl: CGFloat = 40
    }

    enum Motion {
        static func snappy(reduceMotion: Bool) -> Animation? { reduceMotion ? nil : .snappy }
        static func smooth(reduceMotion: Bool) -> Animation? { reduceMotion ? nil : .smooth }
        static func bouncy(reduceMotion: Bool) -> Animation? { reduceMotion ? nil : .bouncy }
    }

    private static func dynamic(_ light: String, dark: String) -> UIColor {
        let (lightColor, darkColor) = (UIColor(hex: light), UIColor(hex: dark))
        return UIColor { $0.userInterfaceStyle == .dark ? darkColor : lightColor }
    }

    private static func adaptive(_ light: String, dark: String) -> Color {
        Color(uiColor: dynamic(light, dark: dark))
    }
}

typealias MacroMeshTheme = MacroMeshTokens

/// Figtree, bundled in Fonts/ under the SIL Open Font License.
enum MacroMeshFont {
    static func register() {
        for weight in ["Regular", "Medium", "SemiBold", "Bold"] {
            guard let url = Bundle.main.url(forResource: "Figtree-\(weight)", withExtension: "ttf") else {
                assertionFailure("Figtree-\(weight).ttf is not in the app")
                continue
            }
            CTFontManagerRegisterFontsForURL(url as CFURL, .process, nil)
        }
        UINavigationBar.appearance().titleTextAttributes = [.font: scaled("SemiBold", 17, .headline)]
        UINavigationBar.appearance().largeTitleTextAttributes = [.font: scaled("Bold", 30, .largeTitle)]
        for state in [UIControl.State.normal, .selected] {
            UITabBarItem.appearance().setTitleTextAttributes([.font: tabTitle], for: state)
        }
    }

    static var tabTitle: UIFont { face("Medium", 11) }

    static func name(_ weight: Font.Weight) -> String {
        switch weight {
        case .bold, .heavy, .black: "Figtree-Bold"
        case .semibold: "Figtree-SemiBold"
        case .medium: "Figtree-Medium"
        default: "Figtree-Regular"
        }
    }

    static func size(_ style: Font.TextStyle) -> CGFloat {
        switch style {
        case .largeTitle: 32
        case .title: 27
        case .title2: 22
        case .title3: 20
        case .callout: 16
        case .subheadline: 15
        case .footnote: 14
        case .caption: 13
        case .caption2: 12
        default: 17
        }
    }

    private static func face(_ weight: String, _ size: CGFloat) -> UIFont {
        UIFont(name: "Figtree-\(weight)", size: size) ?? .systemFont(ofSize: size, weight: .semibold)
    }

    // Bars don't grow with text size on iOS, so cap the title the way the system does.
    private static func scaled(_ weight: String, _ size: CGFloat, _ style: UIFont.TextStyle) -> UIFont {
        UIFontMetrics(forTextStyle: style).scaledFont(for: face(weight, size), maximumPointSize: size * 1.25)
    }
}

extension Font {
    /// Figtree at a text style's size. It grows with the person's text size setting.
    static func mm(_ style: Font.TextStyle, _ weight: Font.Weight? = nil) -> Font {
        let weight = weight ?? (style == .headline ? .semibold : .regular)
        return .custom(MacroMeshFont.name(weight), size: MacroMeshFont.size(style), relativeTo: style)
    }

    static func mm(size: CGFloat, _ weight: Font.Weight, relativeTo style: Font.TextStyle) -> Font {
        .custom(MacroMeshFont.name(weight), size: size, relativeTo: style)
    }
}

struct MacroMeshBrandMark: View {
    var size: CGFloat = 48

    var body: some View {
        Image("MacroMeshMark")
            .resizable()
            .scaledToFill()
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
            .accessibilityLabel("MacroMesh")
    }
}

struct MacroMeshScreen<Content: View>: View {
    let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        ZStack {
            MacroMeshTokens.background.ignoresSafeArea()
            content
        }
    }
}

extension View {
    /// Settings lists and forms on the plain page. Rows keep their system separators.
    func plainFormBackground() -> some View {
        scrollContentBackground(.hidden).background(MacroMeshTokens.background)
    }
}

struct Hairline: View {
    var body: some View {
        Rectangle()
            .fill(MacroMeshTokens.line)
            .frame(height: 1)
            .accessibilityHidden(true)
    }
}

/// One section of a screen: a hairline, then the content on the page itself.
struct AppCard<Content: View>: View {
    let padding: CGFloat
    let content: Content

    init(padding: CGFloat = 16, @ViewBuilder content: () -> Content) {
        self.padding = padding
        self.content = content()
    }

    var body: some View {
        content
            .padding(.vertical, padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(alignment: .top) { Hairline() }
    }
}

/// A short message or offer that has to stand apart from the page around it.
struct NoticeBox<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        content
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(MacroMeshTokens.field, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusLarge, style: .continuous))
    }
}

struct PrimaryCTAButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.mm(.headline))
            .foregroundStyle(MacroMeshTokens.onAccent)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(MacroMeshTokens.accent, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusLarge, style: .continuous))
            .opacity(!isEnabled ? 0.45 : configuration.isPressed ? 0.8 : 1)
    }
}

struct SecondaryCTAButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.mm(.callout, .semibold))
            .foregroundStyle(configuration.role == .destructive ? MacroMeshTokens.destructive : MacroMeshTokens.accent)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(MacroMeshTokens.field, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusLarge, style: .continuous))
            .opacity(!isEnabled ? 0.45 : configuration.isPressed ? 0.7 : 1)
    }
}

/// A button that is only words. Its whole 44-point row can be tapped, not just the letters.
struct TextButtonStyle: ButtonStyle {
    var fullWidth = false
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(configuration.role == .destructive ? MacroMeshTokens.destructive : MacroMeshTokens.accent)
            .multilineTextAlignment(fullWidth ? .center : .leading)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 44)
            .contentShape(Rectangle())
            .opacity(!isEnabled ? 0.45 : configuration.isPressed ? 0.6 : 1)
    }
}

/// A titled part of a form. The system would shrink and gray the title, and some versions put it in capitals.
struct FormSection<Content: View>: View {
    let title: String
    let content: Content

    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        Section {
            content
        } header: {
            Text(title)
                .font(.mm(.headline))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .textCase(nil)
        }
    }
}

struct SectionHeader: View {
    let title: String
    let subtitle: String?

    init(_ title: String, subtitle: String? = nil) {
        self.title = title
        self.subtitle = subtitle
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .font(.mm(.title3, .bold))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .accessibilityAddTraits(.isHeader)
            if let subtitle {
                Text(subtitle)
                    .font(.mm(.subheadline))
                    .foregroundStyle(MacroMeshTokens.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// Says what goes here and offers the one thing to do about it.
struct EmptyStateCard: View {
    let title: String
    let message: String
    let buttonTitle: String?
    let action: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.mm(.headline))
                .foregroundStyle(MacroMeshTokens.textPrimary)
            Text(message)
                .font(.mm(.subheadline))
                .foregroundStyle(MacroMeshTokens.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
            if let buttonTitle, let action {
                Button(buttonTitle, action: action)
                    .buttonStyle(PrimaryCTAButtonStyle())
                    .padding(.top, 8)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct MacroMeshTextFieldStyle: TextFieldStyle {
    func _body(configuration: TextField<Self._Label>) -> some View {
        configuration
            .font(.mm(.body))
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .background(MacroMeshTokens.field, in: RoundedRectangle(cornerRadius: MacroMeshTokens.radiusMedium, style: .continuous))
    }
}

extension Double {
    /// Whole-number display that matches the web app's Math.round (half rounds up), so the same
    /// meal shows the same calories and grams on both platforms. Int(x) truncated 249.7 to 249.
    var displayWhole: Int {
        guard isFinite else { return 0 }
        return Int((self + 0.5).rounded(.down))
    }
}
