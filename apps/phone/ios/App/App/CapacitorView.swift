import SwiftUI
import Capacitor

/// The page that is the whole app, filling the screen with no status bar over the village.
final class VillageViewController: CAPBridgeViewController {
    override var prefersStatusBarHidden: Bool { true }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(VillageFilesPlugin())
    }
}

struct CapacitorView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> VillageViewController {
        VillageViewController()
    }

    func updateUIViewController(_ controller: VillageViewController, context: Context) {}
}
