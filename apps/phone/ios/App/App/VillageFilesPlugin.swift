import Capacitor
import Foundation
import UIKit

/// The village's saved state as plain files in the app's Application Support folder, for
/// src/storage/native-files.ts. The bridge runs calls one after another on its own queue, so
/// writes land in the order the page asked for them.
@objc(VillageFilesPlugin)
final class VillageFilesPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "VillageFilesPlugin"
    let jsName = "VillageFiles"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "append", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "copy", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "list", returnType: CAPPluginReturnPromise),
    ]

    /// How long the app asks to keep running after leaving the screen, for the page to save.
    private static let savingSeconds = 5.0
    private var savingTask = UIBackgroundTaskIdentifier.invalid

    override func load() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(leftScreen), name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(endSavingTime), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    @objc func read(_ call: CAPPluginCall) {
        run(call) {
            let file = try self.file(call, "path")
            guard FileManager.default.fileExists(atPath: file.path) else { return [:] }
            return ["text": try String(contentsOf: file, encoding: .utf8)]
        }
    }

    @objc func write(_ call: CAPPluginCall) {
        run(call) {
            let file = try self.fileInFolder(call, "path")
            // Atomic: written beside the file and then renamed over it.
            try Data(try self.text(call).utf8).write(to: file, options: .atomic)
            return [:]
        }
    }

    @objc func append(_ call: CAPPluginCall) {
        run(call) {
            let file = try self.fileInFolder(call, "path")
            let data = Data(try self.text(call).utf8)
            guard FileManager.default.fileExists(atPath: file.path) else {
                try data.write(to: file, options: .atomic)
                return [:]
            }
            let handle = try FileHandle(forWritingTo: file)
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: data)
            return [:]
        }
    }

    @objc func copy(_ call: CAPPluginCall) {
        run(call) {
            try FileManager.default.copyItem(at: try self.file(call, "from"), to: try self.fileInFolder(call, "to"))
            return [:]
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        run(call) {
            let file = try self.file(call, "path")
            if FileManager.default.fileExists(atPath: file.path) {
                try FileManager.default.removeItem(at: file)
            }
            return [:]
        }
    }

    @objc func list(_ call: CAPPluginCall) {
        run(call) {
            let name = call.getString("folder") ?? ""
            let folder = name.isEmpty ? try Self.root() : try self.file(call, "folder")
            var isFolder: ObjCBool = false
            guard FileManager.default.fileExists(atPath: folder.path, isDirectory: &isFolder), isFolder.boolValue else {
                return ["names": [String]()]
            }
            let entries = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isRegularFileKey])
            let files = try entries.filter { try $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true }
            return ["names": files.map(\.lastPathComponent)]
        }
    }

    private func run(_ call: CAPPluginCall, _ work: () throws -> [String: Any]) {
        do {
            call.resolve(try work())
        } catch {
            call.reject(error.localizedDescription, nil, error)
        }
    }

    private func text(_ call: CAPPluginCall) throws -> String {
        guard let text = call.getString("text") else { throw VillageFilesError.missing("text") }
        return text
    }

    private func fileInFolder(_ call: CAPPluginCall, _ key: String) throws -> URL {
        let file = try file(call, key)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        return file
    }

    /// Only plain names between the slashes, so no path can leave the app's data folder.
    private func file(_ call: CAPPluginCall, _ key: String) throws -> URL {
        guard let path = call.getString(key), !path.isEmpty else { throw VillageFilesError.missing(key) }
        let names = path.split(separator: "/", omittingEmptySubsequences: false)
        guard names.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }) else { throw VillageFilesError.badPath(path) }
        return names.reduce(try Self.root()) { $0.appendingPathComponent(String($1)) }
    }

    private static func root() throws -> URL {
        try FileManager.default
            .url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("AgentVerse", isDirectory: true)
    }

    @objc private func leftScreen() {
        endSavingTime()
        savingTask = UIApplication.shared.beginBackgroundTask(withName: "Save the village") { [weak self] in self?.endSavingTime() }
        let task = savingTask
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.savingSeconds) { [weak self] in
            if self?.savingTask == task { self?.endSavingTime() }
        }
    }

    @objc private func endSavingTime() {
        guard savingTask != .invalid else { return }
        UIApplication.shared.endBackgroundTask(savingTask)
        savingTask = .invalid
    }
}

private enum VillageFilesError: LocalizedError {
    case missing(String)
    case badPath(String)

    var errorDescription: String? {
        switch self {
        case .missing(let key): return "The \(key) is missing."
        case .badPath(let path): return "Not a file inside the village's folder: \(path)"
        }
    }
}
