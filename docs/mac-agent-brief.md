# Brief: get AgentVerse running on this Mac

You are a coding agent with shell access on the owner's Mac. You have not seen this project before. This file is your complete brief; read all of it before running anything.

## The project and the goal

AgentVerse is a desktop app (Electron, TypeScript, PixiJS) that shows AI agents as villagers in a top-down pixel-art village: you click a villager to talk to it, and each villager is backed either by a free simulated agent or by a real Claude agent through the Claude Agent SDK. Its main process runs a world simulation, the agent runtime and an orchestrator ("town hall"), and its window draws the village. It has been developed and tested only on Windows 11.

Your goal, in order:

1. Get it running from source on this Mac (`npm run dev`).
2. Build the local app (`npm run package`) and open it as a normal double-clickable `.app`.
3. Fix whatever is Mac-specific along the way, and push the fixes to the `mac` branch.

This is a local build for the owner's own use. It is ad-hoc signed, not signed with an Apple Developer identity, and not notarised.

## Rules

- **Never read, print, copy or search for API keys, tokens or credential files**: not `~/.claude`, not the Keychain, not environment variables holding keys, not the app's `credentials` folder. The owner enters their own key in the app's Settings panel. The only key string you may ever use is the deliberately invalid `sk-ant-invalid-smoke-test`, and only through the verification script described below.
- Test with the **simulated agent** (the default for every villager) and the **scripted planner** in the town hall (the default brain). They cost nothing and touch nothing real.
- Do not sign with, create or request any Apple Developer identity or certificate, and do not notarise.
- When you launch the app yourself, use a throwaway data folder: `AGENTVERSE_DATA_DIR=$(mktemp -d)`. The owner's real data lives in `~/Library/Application Support/AgentVerse`; leave it alone unless the owner asks. Close the app when you are done and make sure no `AgentVerse`, `Electron` or `claude` process of yours is left running (`pgrep -fl "AgentVerse|Electron|claude-agent-sdk"`).
- Keep changes small and focused. After each change run `npm test` and `npm run typecheck`. Commit on `mac` with a message that says why the change was needed, then push. Do not rewrite history and do not commit `apps/desktop/release/`, `out/` or `node_modules/` (they are git-ignored).
- If something needs a decision (a behaviour change, a trade-off, anything touching the trust policy or how keys are stored), stop and ask the owner. Do not guess.

## Out of scope

Notarisation, distribution to other people, installers, auto-update, and the planned wallpaper mode.

## 1. Prerequisites

> **Selecting Node reliably.** On this Mac the default `node` is an Intel build that cannot run, and `nvm use` has silently failed inside chained shell commands. In every shell command, put the right version first on the path instead: `export PATH="$HOME/.nvm/versions/node/v26.14.0/bin:$PATH"`, then check `node --version` prints v26.14.0 and `node -p process.arch` prints arm64. An Intel Node would also make the packaged app an Intel build.


Check each; install only what is missing, and ask the owner before installing anything system-wide.

| What | Check | Notes |
|---|---|---|
| macOS on Apple silicon or Intel | `uname -m` (`arm64` or `x86_64`) | The build is made for the architecture of the Node that runs it |
| Node.js 24 or newer | `node -v`; `node -p process.arch` | The project is developed on Node 26.14.0 (`.node-version`); `package.json` says 22.12 minimum, but use 24+. On Apple silicon `node -p process.arch` must print `arm64`: an x64 Node running under Rosetta would build an Intel app |
| npm | `npm -v` | Comes with Node |
| git | `git --version` | On a fresh Mac this command offers to install the Xcode Command Line Tools; that is the only reason you might need them. Nothing in the build compiles native code, and `codesign` is part of macOS itself |
| Network access | | `npm install` downloads packages and Electron; the first `npm run package` downloads Electron again for packaging (cached in `~/Library/Caches/electron`) |

## 2. Get the code

```sh
git clone git@github.com:standon99/AgentVerse.git   # or https://github.com/standon99/AgentVerse.git
cd AgentVerse
git checkout mac
npm install
```

Success: `npm install` ends without errors. It also downloads the Electron runtime (the root `postinstall` script). Warnings about install scripts "not covered by allowScripts" are expected.

Check that npm installed the Mac build of Claude Code, which ships inside an SDK platform package:

```sh
ls node_modules/@anthropic-ai/
# expect claude-agent-sdk and claude-agent-sdk-darwin-arm64 (or -darwin-x64 on Intel)
```

Likely failures:
- No `claude-agent-sdk-darwin-*` folder: optional dependencies were skipped. Run `npm install` again without `--omit=optional` and check `npm config get omit` is empty.
- Electron download fails: re-run `node node_modules/electron/install.js` and check the network.

## 3. Tests and type checks

```sh
npm test            # vitest, the whole workspace
npm run typecheck
```

Success: all test files pass (one Claude smoke test is skipped on purpose) and the type check prints no errors.

The suite has only ever run on Windows. A failure here that mentions paths, case, `/private/var` versus `/var`, line endings or a shell is probably a real Mac difference: read the test, decide whether the test or the code assumes Windows, and fix the right one. Anything in `packages/agents/src/trust/` is security-relevant: explain the problem and ask the owner before changing behaviour there.

## 4. Run from source

```sh
AGENTVERSE_DATA_DIR=$(mktemp -d) npm run dev
```

Success: a window titled "AgentVerse" opens showing grass, forest, a stream and eight villagers walking about. The terminal shows `[village] World created (seed ..., 64x40 tiles, 8 villagers).` In development the Dock shows the AgentVerse icon. Quit with Cmd+Q (closing the window does not quit on macOS; clicking the Dock icon reopens it). On quit the terminal shows `Village stopped; world and director saved.`

Likely failures:
- Lines starting `[view error]` in the terminal: errors from the page. Fix them in `apps/desktop/src/renderer/`.
- The window stays blank green: the page failed to load its art. Look for 404s in the `[view ...]` lines.

## 5. Build and open the app

```sh
npm run package
```

This builds the app (`apps/desktop/out`) and packages it with electron-builder (configuration: `apps/desktop/electron-builder.config.mjs`, the one place for packaging settings). Success: the log contains a `signing` line with `identityName=-` (the ad-hoc signature) and ends after `building target=zip`. The output is:

- `apps/desktop/release/mac-arm64/AgentVerse.app` (on Intel: `release/mac/AgentVerse.app`)
- `apps/desktop/release/AgentVerse-0.0.0-arm64-mac.zip` (a zip of the same app; the exact name may differ)

To build only the `.app` and skip the zip (faster, and half the disk space), run `npm run package:dir` instead. Its log ends after the `signing` line. Extra flags do not pass through `npm run package -- --dir`: npm takes them as its own settings and electron-builder never sees them.

Check the result:

```sh
APP="apps/desktop/release/mac-arm64/AgentVerse.app"
codesign -dv --verbose=2 "$APP" 2>&1 | grep -E "Signature|Identifier|flags"    # expect Signature=adhoc
codesign --verify --deep --strict --verbose=2 "$APP"                           # expect "valid on disk"
file "$APP/Contents/MacOS/AgentVerse"                                       # expect arm64 on Apple silicon
ls "$APP/Contents/Resources/app.asar.unpacked/node_modules/@anthropic-ai/"     # expect claude-agent-sdk-darwin-arm64
```

Open it with `open "$APP"`, or copy it to `/Applications` first (`ditto "$APP" "/Applications/AgentVerse.app"`) if the owner wants it there. The packaged app uses the same data folder as `npm run dev` (`~/Library/Application Support/AgentVerse`) unless `AGENTVERSE_DATA_DIR` is set.

Likely failures:
- The `signing` line shows a real identity name instead of `-`: electron-builder matched a certificate in the Keychain. Stop and tell the owner; do not use it.
- "skipped macOS code signing" in the log: the configuration's `identity: '-'` is not being applied. An unsigned app will not run on Apple silicon. Check the config file was loaded (the log names it).
- The app is "damaged" or "can't be opened": the app was downloaded or copied in a way that added the quarantine attribute, or the signature is broken. Re-run the `codesign --verify` command above and report what it says.
- The app opens and quits at once: run the binary from the terminal to see its output: `AGENTVERSE_DATA_DIR=$(mktemp -d) "$APP/Contents/MacOS/AgentVerse"`.

## 6. Verify the app without the screen

`apps/desktop/scripts/verify-packaged.mjs` starts the app with a fresh temporary data folder and Chromium's remote-debugging port on 127.0.0.1, drives the page through the DevTools protocol (Node's built-in `fetch` and `WebSocket`; no extra packages) and prints PASS or FAIL for each check and a summary. It removes its data folder and stops the app at the end.

```sh
npm run package:verify                    # the packaged app in apps/desktop/release
npm run package:verify -- --claude        # also the Claude Code check (one rejected request to Anthropic)
npm run build && npm run package:verify -- --unpackaged --claude   # the built app without packaging
npm run package:verify -- --app "/Applications/AgentVerse.app"  # an app somewhere else
```

It checks:

0. The packaged app carries the AgentVerse icon. On macOS, `Contents/Resources/icon.icns` exists and `Info.plist` names it. On Windows, `out/renderer/app-icon/icon.ico` is in the app archive.
1. The page loads from `app://village/index.html` (the packaged files, not a dev server).
2. The art manifest and every villager image load; no request fails; no console errors.
3. `window.village.getWorld()` returns a world with 8 villagers.
4. A simulated villager answers a prompt (approval requests are denied automatically).
5. With `--claude`: the main process found the unpacked Claude Code binary (`app.asar.unpacked` in the path); with the dummy key `sk-ant-invalid-smoke-test` stored and one villager switched to Claude, a prompt fails with an authentication error from Anthropic; the key is removed again. This proves Claude Code starts from inside the packaged app and does not fall back to any other login on this Mac. **If that Claude turn succeeds, isolation is broken: stop everything and tell the owner.**
6. Quitting saves `world.json` and the app logs `Village stopped; world and director saved.` On macOS closing the window does not quit the app, so the script then sends SIGTERM, which Electron should turn into a normal quit. If only this check fails, quit the app by hand with Cmd+Q on a test data folder and look for the log line before concluding that saving is broken.

The packaged verifier reports 13 checks on Windows and macOS, or 16 with `--claude`.

A failed `--claude` run with `encryptionAvailable=false` means Electron's `safeStorage` could not use the Keychain; see item 1 below.

## 7. What needs the owner's eyes

Ask the owner to open the app and check these; you cannot judge them from the shell:

- **Art crispness on a Retina display.** Pixel art should be sharp, not blurred, at every zoom level (the renderer uses the display's pixel ratio: `apps/desktop/src/renderer/scene/village-scene.ts`).
- **Fonts.** The pixel fonts (Pixelify Sans, Silkscreen, VT323) should render in the town hall panel and bubbles, not a fallback system font.
- **The Keychain prompt.** The first time a key is saved or read, macOS may ask to let "AgentVerse" use "AgentVerse Safe Storage" in the Keychain. Expected; the owner chooses. Each rebuild changes the ad-hoc signature, so the prompt may come back after every `npm run package`.
- **Trackpad and mouse.** Click a villager (bubble), double-click (chat window), drag a villager to carry it, drag empty ground to pan, two-finger scroll and pinch (zoom), right-click and Ctrl-click (menus).
- **The town hall panel** (`T` key): give an instruction, press Play, watch villagers take tasks.
- **Copy and paste** in the prompt field and the API key field (Cmd+C, Cmd+V). Electron's default application menu provides the Edit items; the app does not replace it.
- **The window**: title bar, traffic-light buttons, full screen, resizing, and that closing the window and clicking the Dock icon brings it back.
- **A real key, if the owner wants**: they paste their own key in a villager's Settings, choose "Claude (needs an API key)" and send a prompt. You do not do this step.

## 8. Untested on macOS, most likely to need fixing first

1. **Keychain and `safeStorage`.** `apps/desktop/src/main/electron-encryptor.ts`, `secret-store.ts`. Untested on macOS: whether `isAsyncEncryptionAvailable()` is true for an ad-hoc signed app, the Keychain prompt, and re-reading a key after a rebuild (the key is treated as absent if it cannot be decrypted; the owner then enters it again). The app's name is "AgentVerse" in development and packaged (`productName` in `apps/desktop/package.json`), so both use the same Keychain entry.
2. **Path rules on a case-insensitive file system.** `packages/agents/src/trust/path-resolver.ts` now ignores letter case on macOS as well as Windows (fixed and unit-tested on Windows before this branch was pushed), so `~/.CLAUDE/...` is protected like `~/.claude/...`. Confirm the trust-policy tests pass on this Mac. Still open: `/tmp` and `/var` are symbolic links to `/private/...` on macOS and the rules do not follow links (a known limitation); if a test trips on that, report it, do not weaken a rule.
3. **The Claude Code binary after ad-hoc re-signing.** electron-builder re-signs every executable in the bundle, including `Contents/Resources/app.asar.unpacked/node_modules/@anthropic-ai/claude-agent-sdk-darwin-*/claude`, replacing Anthropic's signature with the ad-hoc one. Expected to work (hardened runtime is off), but untested. Symptom if not: the `--claude` check fails with "failed to launch" or the process is killed. Fix to try: in `apps/desktop/electron-builder.config.mjs` add `signIgnore: ['claude-agent-sdk-darwin-[^/]+/claude$']` under `mac` (a list of regular expressions; electron-builder then leaves Anthropic's signature in place), rebuild and re-verify. How the path is found at run time: `apps/desktop/src/main/claude-executable.ts`, wired in `composition.ts`.
4. **Quitting.** `apps/desktop/src/main/index.ts`: on macOS the app stays alive with no window, the Dock icon reopens it (`activate`), and Cmd+Q runs `before-quit`, which stops the agents and saves the world. Check Cmd+Q saves (`world.json` timestamp in the data folder) and that the verification script's SIGTERM path does too.
5. **Input on a trackpad.** `apps/desktop/src/renderer/input/pointer-source.ts` and `standalone-bindings.ts`. Two-finger scrolling arrives as wheel events and zooms (it does not pan); pinch arrives as wheel events with `ctrlKey`; Ctrl-click arrives as a left button press with `ctrlKey` plus a `contextmenu` event, which may not open the villager menu. Ask the owner how it feels before changing anything.
6. **Shell command classification.** `packages/agents/src/trust/shell-classifier.ts` classifies commands a Claude agent wants to run. macOS uses zsh and BSD tools (`sed -i ''`, `open`, `pbcopy`); unrecognised commands count as risky, so the failure mode is extra approval prompts, not missing ones.
7. **Retina scaling and fonts**, see section 7.
8. **The window's title bar** is the standard macOS one (`apps/desktop/src/main/village-window.ts`, `autoHideMenuBar` only affects Windows and Linux).

Linux is out of scope for you, but for reference: `npm run package` there produces `apps/desktop/release/linux-unpacked/agentverse`, and storing a key needs a running keyring (GNOME Keyring or KWallet).

## How the packaging works (for when something breaks)

- `apps/desktop/package.json` lists in `dependencies` only what the built app loads at run time: `@anthropic-ai/claude-agent-sdk`. Everything else (the workspace packages, PixiJS, fonts) is a dev dependency and bundled into `apps/desktop/out` by electron-vite. electron-builder copies `out/` plus the production dependencies into `app.asar`.
- The SDK starts Claude Code, a native executable from the platform package `npm install` chose for this machine (`@anthropic-ai/claude-agent-sdk-darwin-arm64` here). A program cannot run from inside `app.asar`, so `asarUnpack` keeps those packages in `app.asar.unpacked`, and the main process passes that path to the SDK (`pathToClaudeCodeExecutable`) when `app.isPackaged`. That is why each build contains only its own platform's binary, and why the Mac app must be built on a Mac.
- Signing: `mac.identity: '-'` asks electron-builder (26.x) for an ad-hoc signature; without it, electron-builder finds no certificate and skips signing, and Apple silicon will not run an unsigned app. `hardenedRuntime: false` because electron-builder's documentation says ad-hoc signing with the hardened runtime on needs the `com.apple.security.cs.disable-library-validation` entitlement or the app fails to launch; the hardened runtime only matters for notarisation. Option descriptions: `node_modules/app-builder-lib/scheme.json`.
- The size is dominated by two binaries: Electron (about 250 MB on Windows) and Claude Code (about 360 MB on Windows); the app itself is about 20 MB.

## Prompt for the owner to give their Mac agent

> You are working in the AgentVerse repository on my Mac. Clone `git@github.com:standon99/AgentVerse.git` if it is not already here, check out the `mac` branch, then read `docs/mac-agent-brief.md` in full and follow it: get the app running from source, build and verify the local app, and fix what is Mac-specific, committing and pushing small fixes to `mac`. Follow the brief's rules strictly: never read or print API keys or credential files, use only the simulated agent and the dummy key the brief names, do not use any Apple Developer identity, and ask me before any decision the brief marks for me. When you are done, tell me what you changed, what passed, and what you need me to look at.
