# Agent Village (working title)

AI agents as villagers in a top-down pixel-art village, instead of in chat windows.

Chat windows are a dull way to live with agents. Agent Village puts each agent in a small world as a villager: you look down on the village, your cursor is your presence in it, and the villagers come to you when they need something. A villager you are talking to is a real agent (or a free simulated one); when it is not working for you, it chops wood, fishes and wanders like everyone else.

Today it runs as a standalone desktop window. Running as a live wallpaper is planned, not built.

![The village from above: a cobbled street with a town hall, an inn and stone huts along it, lamp posts, a signpost at the junction, a fountain, a river with a wooden bridge, and villagers walking about.](docs/images/village-overview.png)

The picture shows the sample town from the browser preview (`?scenario=city`, see [Commands](#commands)), not what a new world starts with.

## Contents

- [What you can do today](#what-you-can-do-today)
- [Quick start](#quick-start)
- [Controls](#controls)
- [How it works](#how-it-works)
- [Commands](#commands)
- [Project layout](#project-layout)
- [Status and known limitations](#status-and-known-limitations)
- [Planned](#planned)
- [Art, credits and licences](#art-credits-and-licences)
- [Contributing](#contributing)

## What you can do today

The app generates a world of forest, rocks, meadows and a stream, with eight villagers living in it. Each villager wears one of 16 looks. A new world has no roads or buildings: you lay out a town with the map editor, or ask the orchestrator to.

**Talk to villagers.** Click a villager to open a conversation bubble over its head and type a prompt. Double-click for the full chat window, which slides in from the right. Each villager keeps its own conversation.

![Bram's conversation bubble, floating below him: no messages yet, a prompt field reading "Ask Bram...", and an "Open chat" link.](docs/images/conversation-bubble.png)

**Approve what agents want to do.** When an agent wants to do something its trust level does not allow on its own, the villager walks over to your cursor and hops, and its bubble shows the request with Allow and Deny. A villager with a finished answer also comes to you. See [Trust levels](#trust-levels) for what needs approval.

**Pick villagers up and put them down.** Drag a villager to carry it; a green outline shows the tile it will land on. Dragging near the window edge scrolls the view. An idle villager carries on with village life where you put it. A villager whose agent is working stays there and works on that spot until the turn ends. Escape while carrying puts it back where it was.

![A villager in a wide-brimmed hat being carried over grass, with a green square on the ground under it marking where it will land.](docs/images/carrying-a-villager.png)

**Give work in the world.** Right-click a villager for its menu: Chat, Settings, Stop (stops its agent's turn), village tasks such as Chop wood, Gather stone, Go fishing, Pick berries and Plant a sapling, pastimes such as Read under a tree, Sit on a bench and Watch the water (offered only where there is a place for them), and Stop what it is doing (cancels its village task). Right-click a tree, rock, quarry, bush, stump, dam, bench, well, water or open ground to have the nearest free villager do something there: chop it, mine or quarry it, fish, build a dam, remove a dam, plant a sapling, clear a stump, pick berries, read, sit, draw water, or just go there. Dams reroute the stream. A villager busy with agent work is not available for village tasks.

**Direct the village from the town hall.** Press `T` or click the Town hall button. Give the orchestrator a plain-language instruction such as "dam the stream and replant the forest", and it turns that into villager tasks. Instructions stay until they are done or you remove them. You can also set a theme (one overarching prompt), play or pause it, choose how often it acts (every 15 seconds to every hour; every minute by default) and see its token usage. It starts paused. While paused, villagers follow their own scripted routines.

![The Town hall panel on the right of the window. The orchestrator is playing on a one-minute cadence with the scripted planner. The standing instruction is "dam the stream and replant the forest", and the latest plan has Lena chopping wood for the dam and Otto, Theo and Rosa planting saplings.](docs/images/town-hall-panel.png)

The orchestrator has three interchangeable "brains":

| Brain | What it is | Needs |
|---|---|---|
| Scripted planner | A built-in keyword planner. The default | Nothing: free and offline |
| Claude | Anthropic's API; default model `claude-haiku-5-5` | Your Anthropic API key |
| Local model | Any OpenAI-compatible server. Presets for Ollama, the llama.cpp server and LM Studio, or another address | A model running on that server |

The orchestrator only chooses villager tasks and pieces to place from fixed lists: the action list, and the list of pieces under "Buildings and town pieces" below, with up to three placements per plan. The scripted planner finds the pieces by name in your instruction. It has no tools, no file access and no say over agent permissions. It never reassigns a villager that is busy with your work.

**Build and rearrange with the map editor.** Click the Build button in the top-left corner, beside the Town hall button, or press `B`. The editor opens as a panel on the right and leaves the map visible beside it. It has three tools:

- **Select** picks up a tree, rock or building: drag it somewhere else and let go. Empty ground still pans the map.
- **Place** puts down what you chose in the palette. Click to place one piece. A run or an area (a road, wall, fence or farm plot) is drawn by pressing, dragging and releasing. Where a piece can be placed in more than one way, such as a wall as a Line or a Ring, the panel offers the choice. Right-click or Escape puts the chosen piece away.
- **Erase** removes what you click. A building, a large piece or a construction site asks first. A spring cannot be moved or removed, because it feeds the streams.

The palette groups the pieces as Infrastructure, Farming, Housing, Decoration, Animals and Nature (trees, young trees, saplings, rocks, bushes, flowers and pebbles), with a "My things" section for custom pieces. Each piece shows its size and the materials it costs. "My things" is empty today: nothing in the app makes custom pieces yet (see [Planned](#planned)).

Two buttons choose how a piece is built. **Build instantly**, the default, puts it down at once. **Have villagers build it** turns it into a construction site that villagers supply with materials and build, and **Finish building** completes every open site at once.

Under the cursor, a translucent ghost of the piece shows whether the spot is allowed: it changes colour for a spot that is allowed, allowed with a warning, or refused. The panel says what the piece costs and, when a spot is refused, why. When a spot is allowed but poorly chosen, the panel adds a line of advice, for example that a signpost belongs at a junction or the end of a road, or that a tree would grow over a road. Undo, with its button or `Ctrl+Z`, steps back through your last 50 edits. It cannot bring everything back: something that grows or is harvested returns as new, and a build you cancelled stays cancelled; the panel says so.

![The map editor panel on the right of the window, with Select, Place and Erase tools, a choice between building instantly and having villagers build, and a palette of pieces. A well is selected and its outline follows the cursor on the grass.](docs/images/map-editor.png)

**Buildings and town pieces.** Villagers and the orchestrator build, and you can place the same pieces yourself:

- housing and civic buildings: huts, townhouses, a town hall (the building; the Town hall panel is separate), a tavern, shops, workshops, storehouses, a watchtower and a stone keep;
- a quarry, where villagers cut stone without end;
- wells, market stalls, lamp posts, benches, signposts, a fountain and a statue;
- roads (twice as fast to walk, with bridges where they cross water), bridges, stone walls, wooden fences, gates, farm plots and dams;
- a hay bale, a cart, a wagon and a rowboat (on water only).

Most pieces need wood or stone, which villagers fetch before they build. A road and a farm plot need none, and a hay bale appears at once. Walls and fences get gates where they are needed so nobody is shut in.

**Rules for where things belong.** Each piece has rules about where it fits, in two strengths. A *constraint* refuses a placement: a building needs clear ground in front of its door. A *recommendation* steers it: when you or the orchestrator ask for a piece near somewhere, the planner picks the spot that meets its recommendations best, and the editor's advice tells you what a spot you chose yourself still lacks. A spot you choose is held only to the constraints. For example:

- a signpost belongs at a junction or the end of a road, and away from another signpost; a house stands beside a road; a well stands near houses; a hay bale stands by a field; a quarry stands near rock;
- roads prefer to join existing roads and to run straight, rather than doubling back with a strip of grass between, and they cut through trees rather than going round;
- buildings are kept from hiding roads and each other: a building is not put where its roof would hide a road, another building or a monument behind it, or where a taller building in front would hide it, and the ground in front of a door is kept clear;
- trees are kept from growing over roads and buildings: they are not planted, seeded or regrown where their crown would cover one, and finishing a road or building clears natural trees in its way, but never a tree you placed. You can still plant a tree there by hand; the editor warns you.

**Weather and time of day.** A day in the village has dawn, day, dusk and night, and the weather is clear, cloudy, rain, storm or fog. A small icon beside the Build button shows the weather, or the sun or moon when the sky is clear; hover it to read, for example, "Rain at night". The screen is tinted for cloud, dawn, dusk and night, lamp posts glow at dawn, dusk and night, rain falls with splashes, fog drifts across, and storms add lightning. The weather also changes what happens. Rain makes crops grow twice as fast and a storm one and a half times as fast. Rain, storm and fog slow walking. No campfire can be lit in rain or a storm. In a storm, villagers who are not working for you wait it out beside a building, or under a tree if none is near. In fog, scripted wandering stays within a few tiles.

**Animals.** Chickens, sheep, cows, dogs, cats and ducks live in the village, up to 40 at a time. They wander near where they were put, graze, and go home at night and in storms. Ducks love the water; the others stay on land, and walls, fences and gates stop them. Put them down from the Animals group in the map editor, or ask the orchestrator for them by name. Drag one to carry it elsewhere (the tile where you let go becomes its home), or right-click it and choose Tend to send the nearest free villager to look after it. The Erase tool removes one.

**The look.** Trees are larger and sway in the wind, and turn partly see-through when a villager walks behind them, so nobody is hidden. The grass is textured, with small details on the ground such as tufts and flowers. Flags and banners flutter, chimneys smoke and water shimmers.

**Quit and come back.** The world, the orchestrator's state and every conversation are saved. Villagers you have talked to start asleep after a relaunch; clicking one shows a wake pop-up with its recent conversation. Waking costs nothing until you send the next message.

## Quick start

### Requirements

- [Git](https://git-scm.com) and [Node.js](https://nodejs.org). `package.json` asks for Node 22.12 or newer, but the project is developed and tested only on Node 26.14.0, the version in `.node-version`. Use that version if you can.
- Windows 11 is the only system it has been run on. See [Status](#status-and-known-limitations) for macOS and Linux.
- An Anthropic API key is optional. Everything works without one.

### Install and run

```sh
git clone https://github.com/standon99/AgentVerse.git
cd AgentVerse
npm install
npm run dev
```

`npm install` also downloads the Electron runtime the first time. `npm run dev` opens the village window.

### First steps in the app

1. Click a villager and type something in the bubble. Villagers start on a **simulated agent**: it replies and pretends to use tools, and those pretend tool calls go through the same trust rules as a real agent's, so it asks for approval now and then. It costs nothing and nothing real happens.
2. Press `T` to open the town hall, type an instruction, press Enter, then press Play.
3. Press `B` to open the map editor, choose a piece in the palette and click the map to place it.
4. To use real Claude agents, right-click a villager and choose **Settings**:
   - paste your Anthropic API key under "Anthropic API key" and click **Save key**;
   - set Provider to "Claude (needs an API key)" and click **Save**.

   The provider is set per villager; the key is shared by all villagers and by the orchestrator's Claude brain. New villagers default to the model `claude-opus-5-5` and the trust level "Ask before risky actions"; both can be changed in the same panel.

About the key:

- You bring your own key from the Anthropic Console. Usage is billed by Anthropic to the key's owner.
- A claude.ai subscription login is not used. The app sets the key explicitly for every agent process and gives each one its own configuration folder, so agents do not fall back to an existing Claude Code login on your machine.
- The key is encrypted with your operating system's secure storage (Electron `safeStorage`) and saved in the app's data folder. It is never shown again and never sent to the village view. On Linux this needs an unlocked keyring such as GNOME Keyring or KWallet.
- No keys or other secrets belong in this repository.

### Where data is kept

All app data lives in one folder: `%APPDATA%\Agent Village` on Windows, or the equivalent per-user application data folder elsewhere. It holds the world, the orchestrator's state, villager profiles and journals, agent sessions, the encrypted key, and each villager's workspace folder.

Set `AGENT_VILLAGE_DATA_DIR` to use another folder, for a portable install or a throwaway test profile:

```powershell
# PowerShell
$env:AGENT_VILLAGE_DATA_DIR = "C:\temp\village-test"; npm run dev
```

```sh
# bash
AGENT_VILLAGE_DATA_DIR=/tmp/village-test npm run dev
```

## Controls

| Input | What it does |
|---|---|
| Click a villager | Open its conversation bubble (or the wake pop-up if it is asleep) |
| Double-click a villager | Open the full chat window on the right |
| Hover a villager | Show its pending request or finished result, if it has one |
| Drag a villager | Pick it up and carry it; release to put it down |
| Escape while carrying | Put the villager back where it was picked up |
| Drag an animal | Pick it up and carry it; release to put it down |
| Drag empty ground | Pan the view |
| Drag with the middle button | Pan the view from anywhere, including while placing something |
| Mouse wheel | Zoom in and out around the pointer |
| `+` and `-` | Zoom in or out to the next whole level |
| `0` | Back to the starting zoom |
| Right-click a villager | Villager menu: Chat, Settings, Stop, village tasks, pastimes |
| Right-click an animal | Tend: the nearest free villager comes to look after it |
| Right-click ground, a tree, rock, quarry, bush, stump, dam, bench, well or water | Tasks for the nearest free villager |
| Click empty ground | Close bubbles and menus |
| `T`, or the Town hall button | Open or close the town hall |
| `B`, or the Build button | Open or close the map editor |
| With the map editor open: click | Place the chosen piece, or erase what is under the pointer (Erase tool) |
| With the map editor open: press, drag, release | Draw a run or an area (Place tool), or move a tree, rock or building (Select tool) |
| With the map editor open: right-click or Escape | Put the chosen piece away |
| `Ctrl+Z` | Undo the last map editor change (not in a text field) |
| Escape | Close bubbles, menus and pop-ups |
| Enter (in a prompt field) | Send |

## How it works

### Packages

The code is a TypeScript monorepo using npm workspaces. Modules talk through narrow interfaces, and the types shared across modules and processes live in `packages/protocol`, so each can be replaced or tested alone.

| Package | Role |
|---|---|
| `packages/protocol` | Types shared across modules and processes. No dependencies |
| `packages/agents` | The agent runtime: providers (simulated, and Claude through the Claude Agent SDK), sessions, and the trust policy that judges every tool call |
| `packages/sim` | The world: terrain, water, villagers, animals, weather and the day, the catalogue of things that can be built with its siting rules, the action list, scripted daily life. No screen and no I/O; deterministic from a seed |
| `packages/director` | The orchestrator: turns instructions and a theme into villager tasks and placements, with the scripted, Claude or local brain behind one interface |
| `packages/custom-art` | The logic for user-made pixel art: a piece format, a pixel toolkit, image import, a built-in artist and a model-backed artist, and a shareable library. No screen of its own, and nothing in the app uses it yet |
| `apps/desktop` | The Electron app: composition root, storage, windows, and the village view drawn with PixiJS |

### Core and view

The app is split into a core and a view:

- The **core** runs in Electron's main process. It owns the world simulation, the agent runtime, the orchestrator and all storage, and keeps running whatever the window is doing. `apps/desktop/src/main/composition.ts` is the one place where concrete objects are created and wired together.
- The **view** is the village window. It draws snapshots and events it receives and sends user commands back. It runs isolated and sandboxed with no Node access, and every argument it sends over IPC is validated in the main process.
- Every user action is a named command (`apps/desktop/src/renderer/input/commands.ts`). Inputs are bound to commands per host, so a future wallpaper host can bind the same commands to different inputs.

### One entry point for world changes

Villagers change the world only through one validated entry point in the simulation, whether the request comes from you, the orchestrator or a villager's own routine. Each request is checked against the live world (does the target exist, can the villager reach it, does it have the wood a dam needs) and refused with a reason if not. Placing a building, road or animal works the same way: a request names a piece and roughly where, and the simulation works out the exact tiles, checks the siting rules and refuses with a reason if the piece does not fit. Your requests outrank the orchestrator's, which outrank villagers' own routines. Agents never touch the world directly; one link in the core maps an agent's state onto its villager (working, waiting for you, asleep).

### Trust levels

Every tool call an agent makes is judged by the trust policy in `packages/agents/src/trust/` before it runs. Each villager works in its own workspace folder and has one of three trust levels, set in its Settings:

| Trust level | Runs without asking | Asks you first |
|---|---|---|
| Ask before every change | Reads inside the workspace and agent bookkeeping | Every write, every command, every network call |
| Ask before risky actions (default) | Routine work inside the workspace: reads, edits, read-only commands | Anything risky (below) |
| Free rein inside its workspace | Everything inside the workspace | Anything that reaches outside the workspace |

"Risky" means, among others: reading or writing outside the workspace; credential-like files such as `.env` or SSH keys; any shell command not on a read-only list, including deleting files, `git push`, `reset --hard`, history rewriting, global or system installs, elevation, sending data out (for example `curl` with a body, `scp`), starting background processes or servers, and changing system settings or the registry; MCP tools and any tool the policy does not recognise. Web fetches and searches are not counted as risky at this level.

Some things are refused at every trust level, reads included:

- the app's own data folder (the key file, the world, journals, agent sessions), except the villager's own workspace inside it;
- your Claude Code configuration folder (`~/.claude`);
- any change to permission settings or hooks.

This is confinement by rule, not an operating-system sandbox. Shell commands are classified by pattern, and anything unrecognised counts as risky.

## Commands

Run from the repository root.

| Command | What it does |
|---|---|
| `npm run dev` | Start the desktop app |
| `npm run dev:web` | The village in a browser at `http://localhost:5273`, on simulated agents. Add `?seed=3` to pick the world (without it every load is a new world), `?scenario=waiting-approval` (or `has-result`, `dormant-old`, `long-history`, among others) to start in a given state, or `?scenario=ui-gallery` to see every UI component. `?scenario=town` starts in a built-up village with roads, a bridge, farms, huts and a town hall, and `?scenario=city` in a larger town with a square, an inn, a shop, a keep, a quarry, animals and a rowboat. `?weather=` (`clear`, `cloudy`, `rain`, `storm` or `fog`) and `?time=` (`dawn`, `day`, `dusk` or `night`) set the sky, and `?customs=demo` adds a few custom pieces to the editor's "My things". Join them with `&`, for example `?scenario=city&seed=3&weather=rain` |
| `npm run build` | Production build of the app into `apps/desktop/out` (not an installer) |
| `npm run package` | Build a local, unsigned app for the system it runs on into `apps/desktop/release/` (see [Status](#status-and-known-limitations)) |
| `npm run package:verify` | Start the packaged app (run `npm run package` first) with a throwaway data folder, run one simulated agent turn and check that the world was saved. `-- --claude` adds one request with a deliberately invalid key, which Anthropic rejects |
| `npm test` | All unit tests (Vitest) |
| `npm run typecheck` | Type-check every package |
| `npm run assets:check` | Fail if any image lacks an allowed licence, author or source |
| `npm run assets:build` | Rebuild `assets/` from local copies of the LPC art sources (see `tools/asset-pipeline/README.md`) |
| `node --test tools/asset-pipeline/runtime/ tools/asset-pipeline/lib/` | The asset pipeline's own tests: the reference drawing logic the renderer ports, and the pipeline's helpers |
| `npm run demo -w @agent-village/sim -- 3` | The world simulation in the terminal for seed 3: a text map, a town built from placements by scripted life, town life, a dam rerouting the stream, and what the orchestrator reads (the action list, the list of things it can build and the digest) |
| `npm run demo -w @agent-village/director -- "dam the stream"` | The orchestrator carrying out an instruction in the terminal, on the scripted planner by default. `-- --help` lists options for a local model or Claude |
| `npm run demo -w @agent-village/custom-art -- "a red flag on a stone tower"` | A custom piece of pixel art drawn in the terminal by the built-in artist. `-- --help` lists options for drawing with Claude or a local model |

## Project layout

| Path | Contents |
|---|---|
| `packages/` | `protocol`, `agents`, `sim`, `director`, `custom-art` (see [Packages](#packages)) |
| `apps/desktop/src/main` | Electron main process: composition, IPC, storage, key store, window |
| `apps/desktop/src/core` | The core services: villagers, world, map editor, orchestrator, and the link between agents and the world |
| `apps/desktop/src/renderer` | The village view: scene, input, the map editor's behaviour, UI panels and bubbles, art loading, and the simulated bridge behind the browser preview |
| `assets/` | The art, its `manifest.json`, `CREDITS.md` and a renderer guide (`assets/README.md`) |
| `tools/asset-pipeline` | Builds and checks `assets/`, with its own tests |
| `tools/style-renders` | Throwaway scripts used to compare candidate art styles |
| `.github/workflows/checks.yml` | The checks run on every pull request and on pushes to `main` (see [Contributing](#contributing)) |
| `docs/phase0-assessment.md` | Feasibility study, stack choice, architecture, milestones and decisions |
| `docs/milestone-0.md` | What was verified for the first milestone, and how |
| `docs/mac-agent-brief.md` | Steps for getting the app running on a Mac |

## Status and known limitations

Early. The app is a standalone window with a generated world, eight villagers, the orchestrator and a map editor. Villagers can build a town, and the village has weather and a day and night, but a new world starts wild and there is no screen yet for making your own art.

What has been run end to end: the simulated agent and the scripted planner, in the desktop app and in the browser preview. The test suite (`npm test`) passes.

What is implemented but not yet exercised for real:

- **Real Claude conversations.** The Claude provider is unit-tested against scripted SDK messages. In the app it has only been run with a deliberately invalid key: Claude Code started, reached Anthropic and reported the authentication failure, which also showed it does not fall back to an existing Claude Code login. A successful turn with a real key (streaming, a real approval, resuming a session) has not been tried.
- **The orchestrator's Claude and local-model brains.** Both are unit-tested against fakes and have not been run against the real API or a real local model.

Platforms: developed and run on Windows 11 only. It is built from cross-platform parts (Electron, Node, PixiJS) and is meant to run on macOS and Linux. Beyond the automated checks (tests, type check, build, asset check), which run on Windows and Linux for every pull request and push to `main` and on macOS for pushes to `main`, it is untested there.

Known limitations:

- `npm run package` builds a local, unsigned app for the system it runs on (output in `apps/desktop/release/`). It has been verified on Windows only, including the bundled Claude Code program starting from inside the package. There is no installer, signing, notarisation or auto-update, and no app icon yet.
- Switching a villager between the simulated and Claude providers starts a new session; the previous provider's conversation memory is no longer used.
- Trust rules do not follow symbolic links, and shell commands are classified by pattern. It is not a sandbox.
- An interrupted turn relies on Claude Code sending a final result; there is no timeout.
- The cost of an agent turn is recorded but not shown. The orchestrator's token usage is shown in the town hall.
- Claude's question tool is switched off because there is no UI for it yet.
- Some world art is a stand-in (for example young trees and the dam). See "Known gaps" in `assets/README.md`.
- "My things" in the map editor stays empty in the app. The simulation can register custom pieces (the browser preview does it with `?customs=demo`), but nothing in the app lets you make one.
- The weather changes by itself and cannot be chosen from inside the app; only the browser preview can set it, with `?weather=`.
- Storage is plain JSON files for now.

## Planned

None of the following is built yet. The order and details may change; `docs/phase0-assessment.md` has the reasoning.

- **Desktop presence.** The village as a desktop-layer window or a true live wallpaper, plus a small overlay so villagers can reach you while other windows cover the desktop.
- **Context sharing.** Drag two villagers together to share context between their conversations, for example by swapping summaries.
- **Working with several villagers.** Box-select and group prompts (one prompt fanned out to several villagers), an approval queue, notifications, spend caps, and git worktrees so villagers on the same repository do not trample each other.
- **Villager lifecycle.** Spawn and remove villagers, choose their looks, suggest a look from what a conversation is about, dormant villagers sleeping in huts, and a searchable town register.
- **More looks.** Beyond the current 16; some current looks are only partly convincing with the available art.
- **Painting terrain.** Changing the ground itself by hand in the map editor. Placing roads, farm plots, buildings and other pieces is built; painting grass, sand and other ground is not.
- **Making custom art in the app.** Screens for a pixel editor, for importing an image and for asking an agent or the orchestrator for a piece, so that "My things" in the map editor fills up. The logic for this is in `packages/custom-art`, but no screen uses it yet.
- **Performance levels.** Eco, Balanced and Full, chosen from the machine and power source, with a manual override.
- **Importing chats.** Existing Claude Code sessions, and claude.ai data exports, as villagers.
- **Other providers.** Agents backed by models other than Claude, through a separate, simpler runtime.
- **macOS port.** A platform layer for macOS desktop presence.

![The 16 villager looks in two rows: knight, office worker, caped night hero, wizard, pirate, chef, farmer, professor, ninja, royal, blacksmith, explorer, viking, admiral, festive elf and plain villager. Four are marked with an asterisk.](docs/images/villager-looks.png)

The asterisks mark looks the available art can only partly carry.

## Art, credits and licences

**Code.** The code is released under the MIT License; see [LICENSE](LICENSE). That licence covers the code only, not the art in `assets/` and `docs/images/`.

**Art.** Most images in `assets/` are third-party pixel art from the Liberated Pixel Cup community (the Universal LPC Spritesheet Character Generator and ElizaWy's LPC Revised), used under attribution-only licences: CC0, OGA-BY 3.0, CC-BY 3.0 and CC-BY 4.0. The rest was made for this project with AI assistance, released as CC0 and credited as "Agent Village project (made with AI assistance)". The nature pieces (trees, bushes, a mossy rock, a stump and small ground details) were made for the project with an image model and then reduced to the game's pixel grid and palette. The art keeps its own licences and is not covered by the code licence. Authors, sources and licences are listed in [assets/CREDITS.md](assets/CREDITS.md), with per-file details in `assets/manifest.json`. The images in `docs/images/` are screenshots and renders made from that same art.

The project does not bundle trademarked characters; looks such as the "caped night hero" are original combinations of open-licensed parts.

## Contributing

Before sending a change, run:

```sh
npm test
npm run typecheck
npm run build
npm run assets:check
node --test tools/asset-pipeline/runtime/ tools/asset-pipeline/lib/
```

The same checks run on every pull request and on pushes to `main` (`.github/workflows/checks.yml`), on Ubuntu and Windows, and also on macOS for pushes to `main`.

One test, a smoke test of the real Claude Code process, is skipped unless `RUN_CLAUDE_SMOKE=1` is set. It uses a deliberately invalid key and makes one request that Anthropic rejects.

Every image in `assets/` needs a licence entry: an allowed licence, its authors and a source URL in `assets/manifest.json`. `npm run assets:check` fails otherwise. Do not edit `assets/` by hand; it is generated by `npm run assets:build`.
