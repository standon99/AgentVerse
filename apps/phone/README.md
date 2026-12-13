# AgentVerse for iPhone and iPad

One app for both: the desktop app's own view and core, imported from `apps/desktop`, in a [Capacitor](https://capacitorjs.com) web view. The village is saved on the device and does not sync with the desktop app. Villagers run on the simulated agent; API keys cannot be stored yet.

## Build and run

You need a Mac with Xcode, and Node.js as in the repository's `.node-version`. From the repository root:

```sh
npm ci
npm run sync -w @agentverse/phone
open apps/phone/ios/App/App.xcodeproj
```

Choose an iPhone or iPad simulator (iOS 17 or later) and press Run. After a change to the page, run `sync` again.

`npm run dev -w @agentverse/phone` serves the page at http://localhost:5274 for an ordinary browser; nothing is saved there.

## Touch

| Touch | What it does |
|---|---|
| Tap a villager | Open its conversation bubble |
| Double-tap a villager | Open the full chat |
| Drag the ground | Move the map |
| Drag a villager | Pick it up and carry it |
| Hold a finger still | The right-click menu |
| Two fingers | Zoom, and move the map from anywhere |

## Where things are

- `src/device-village.ts`: the bridge the view talks to, running the core in the page
- `src/storage/`: saved state as files, laid out like the desktop app's data folder
- `src/device.css`: safe areas and touch-screen styles
- `ios/App/App/VillageFilesPlugin.swift`: the native side of the files, in Application Support
- `tooling/build-icon.mjs`: draws the app icon from the shared master
