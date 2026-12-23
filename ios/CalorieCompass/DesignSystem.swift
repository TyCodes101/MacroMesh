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
