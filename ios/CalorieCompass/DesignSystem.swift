import SwiftUI

public extension View {
    /// Leaves a little room between the last section and the tab bar.
    func macroMeshTabBarSpacer() -> some View {
        safeAreaInset(edge: .bottom) {
            Color.clear
                .frame(height: 24)
                .accessibilityHidden(true)
        }
    }
}

// Weight History Timeline
public struct WeightHistoryTimelineView: View {
    public struct Row: Identifiable, Equatable {
        public let id: String
        public let date: Date
        public let weightLbs: Double
        public let deltaLbs: Double?
    }

    let title: String
    let subtitle: String
    let rows: [Row]

    public init(title: String = "Weight history", subtitle: String = "Recent weigh-ins", rows: [Row]) {
        self.title = title
        self.subtitle = subtitle
        self.rows = rows
    }

    public var body: some View {
        AppCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                SectionHeader(title, subtitle: subtitle)

                if rows.isEmpty {
                    EmptyStateCard(
                        title: "Your weigh-ins will appear here",
                        message: "Log 2–3 weigh-ins to unlock a clearer trend.",
                        buttonTitle: nil,
                        action: nil
                    )
                } else {
                    VStack(spacing: 0) {
                        ForEach(rows.prefix(10)) { row in
                            WeightHistoryRow(row: row)
                        }
                    }
                }
            }
        }
        .accessibilityElement(children: .contain)
    }
}

private struct WeightHistoryRow: View {
    let row: WeightHistoryTimelineView.Row

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(Self.dateFormatter.string(from: row.date))
                    .font(.mm(.caption, .semibold))
                    .foregroundColor(MacroMeshTheme.muted)
                Text(String(format: "%.1f lbs", row.weightLbs))
                    .font(.mm(.subheadline, .semibold))
                    .foregroundColor(MacroMeshTheme.text)
            }
            Spacer(minLength: 0)
            if let delta = row.deltaLbs {
                let isUp = delta > 0.0001
                let isDown = delta < -0.0001
                let isUnusual = abs(delta) >= 10
                let icon = isUnusual ? "exclamationmark.triangle.fill" : (isUp ? "arrow.up" : (isDown ? "arrow.down" : "minus"))
                HStack(spacing: 4) {
                    Image(systemName: icon).font(.mm(.caption2, .bold))
                    Text(String(format: "%+.1f", delta)).font(.mm(.subheadline, .medium).monospacedDigit())
                }
                .foregroundStyle(isUnusual ? MacroMeshTokens.destructive : MacroMeshTokens.textSecondary)
                .accessibilityLabel("Change \(String(format: "%+.1f", delta)) pounds")
            }
        }
        .padding(.vertical, 10)
        .accessibilityElement(children: .combine)
    }

    private static let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        return formatter
    }()
}
