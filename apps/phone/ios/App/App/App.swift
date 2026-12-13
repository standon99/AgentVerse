import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            ZStack {
                // The village's own green, seen around the keyboard.
                Color(red: 0x2f / 255, green: 0x5d / 255, blue: 0x2a / 255)
                    .ignoresSafeArea()
                CapacitorView()
                    // To the edges of the screen, but not under the keyboard: the page gets the room above
                    // it, so whatever stands at the bottom of the page stands on top of the keyboard.
                    .ignoresSafeArea(.container)
            }
                .onOpenURL { url in
                    SceneDelegateProxy.shared.handle(openURL: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
