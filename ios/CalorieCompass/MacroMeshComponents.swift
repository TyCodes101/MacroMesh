import SwiftUI

typealias MMCard = AppCard

/// Says something out loud to someone using VoiceOver, such as a reply or an error they can't see arrive.
/// It is read in full even when the screen changes at the same moment.
enum Spoken {
    static func say(_ message: String) {
        var speech = AttributedString(message)
        speech.accessibilitySpeechAnnouncementPriority = .high
        AccessibilityNotification.Announcement(speech).post()
    }
}

extension View {
    /// Reads a message out loud when it appears or changes.
    func spoken(_ message: String?) -> some View {
        onChange(of: message, initial: true) { _, message in
            if let message, !message.isEmpty { Spoken.say(message) }
        }
    }
}

/// A rounded bar on a quiet track. The label beside it carries the numbers.
struct ProgressBar: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let progress: Double
    var color: Color = MacroMeshTokens.accent
    var track: Color = MacroMeshTokens.line
    /// Empty until the bar is on screen, so it grows into place.
    @State private var appeared = false

    private var shown: Double { appeared || reduceMotion ? filled : 0 }
    private var filled: Double { progress.isFinite ? min(max(progress, 0), 1) : 0 }

    var body: some View {
        GeometryReader { proxy in
            Capsule()
                .fill(track)
                .overlay(alignment: .leading) {
                    if filled > 0 {
                        Capsule().fill(color).frame(width: max(8, proxy.size.width * shown))
                    }
                }
        }
        .frame(height: 8)
        .animation(MacroMeshTokens.Motion.smooth(reduceMotion: reduceMotion), value: shown)
        .onAppear { appeared = true }
        .accessibilityElement()
        .accessibilityLabel("Progress")
        .accessibilityValue("\((filled * 100).displayWhole) percent")
    }
}

struct MMMacroBar: View {
    let title: String
    let value: Double
    let goal: Double
    let unit: String
    let tint: Color
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @ScaledMetric(relativeTo: .subheadline) private var labelWidth = 58.0
    @ScaledMetric(relativeTo: .subheadline) private var amountWidth = 92.0

    private var progress: Double { goal > 0 ? value / goal : 0 }

    var body: some View {
        Group {
            if dynamicTypeSize >= .xxLarge {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline) {
                        name
                        Spacer(minLength: 8)
                        amount
                    }
                    ProgressBar(progress: progress, color: tint)
                }
            } else {
                HStack(spacing: 12) {
                    name.frame(width: labelWidth, alignment: .leading)
                    ProgressBar(progress: progress, color: tint)
                    amount.frame(width: amountWidth, alignment: .trailing)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(title)
        .accessibilityValue("\(value.displayWhole) of \(goal.displayWhole) \(unit)")
    }

    private var name: some View {
        Text(title)
            .font(.mm(.subheadline, .medium))
            .foregroundStyle(MacroMeshTokens.textPrimary)
            .lineLimit(1)
    }

    private var amount: some View {
        (Text("\(value.displayWhole)").font(.mm(.subheadline, .semibold)).foregroundColor(MacroMeshTokens.textPrimary)
            + Text(" / \(goal.displayWhole) \(unit)").font(.mm(.subheadline)).foregroundColor(MacroMeshTokens.textSecondary))
            .monospacedDigit()
            .lineLimit(1)
            .minimumScaleFactor(0.8)
    }
}

/// One value in a form: its name stays visible beside what is typed. Tapping anywhere on the row starts typing.
struct LabeledField: View {
    let title: String
    var prompt = ""
    @Binding var text: String
    var keyboard: UIKeyboardType = .default
    var startsFocused = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @FocusState private var focused: Bool

    var body: some View {
        let stacked = dynamicTypeSize.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            Text(title)
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .accessibilityHidden(true)
            TextField(title, text: $text, prompt: Text(prompt).foregroundColor(MacroMeshTokens.textSecondary))
                .keyboardType(keyboard)
                .multilineTextAlignment(stacked ? .leading : .trailing)
                .focused($focused)
                .accessibilityLabel(title)
        }
        .frame(minHeight: 32)
        .contentShape(Rectangle())
        .onTapGesture { focused = true }
        .onAppear { if startsFocused { focused = true } }
    }
}

/// A food or meal the way every list shows it: picture, name, one quiet line, calories on the right.
/// An estimate reads "~440" in gray, so nobody has to open it to see that it is one.
struct FoodRow: View {
    let name: String
    let detail: String
    let calories: Int
    var isEstimate = false
    var needsAttention = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        HStack(spacing: 14) {
            if !dynamicTypeSize.isAccessibilitySize { FoodIcon(name: name) }
            if dynamicTypeSize >= .xxLarge {
                VStack(alignment: .leading, spacing: 2) {
                    words
                    amount
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                words.frame(maxWidth: .infinity, alignment: .leading)
                amount.fixedSize()
            }
        }
        .padding(.vertical, 8)
        .contentShape(Rectangle())
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name)
                .font(.mm(.headline))
                .foregroundStyle(MacroMeshTokens.textPrimary)
                .lineLimit(dynamicTypeSize >= .xxLarge ? nil : 2)
            Text(detail)
                .font(.mm(.footnote))
                .foregroundStyle(needsAttention ? MacroMeshTokens.warning : MacroMeshTokens.textSecondary)
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
    }

    private var amount: some View {
        Text((isEstimate ? "~" : "") + calories.formatted())
            .font(.mm(.headline).monospacedDigit())
            .foregroundStyle(isEstimate ? MacroMeshTokens.textSecondary : MacroMeshTokens.textPrimary)
            .accessibilityLabel("\(isEstimate ? "About " : "")\(calories.formatted()) calories")
    }
}

/// What is left of today's calories, so the review screen can say what a meal leaves. Today keeps it current.
final class TodayBudget: ObservableObject {
    static let shared = TodayBudget()
    @Published private(set) var goal: Double?
    @Published private(set) var remaining: Double?
    private var day: Date?

    func update(goal: Double, eaten: Double) {
        self.goal = goal
        remaining = goal - eaten
        day = Date()
    }

    /// A meal changed or the account did, so the old number can't be trusted until Today loads again.
    func invalidate() { remaining = nil }

    func remaining(after calories: Double) -> Double? {
        guard let remaining, let day, Calendar.current.isDateInToday(day) else { return nil }
        return remaining - calories
    }
}
