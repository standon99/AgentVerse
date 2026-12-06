# Agent Village: Phase 0 assessment

Date: 2026-12-05. Status: for review. No app code has been written.

## Decisions after review (2026-12-05)

This section records what was decided after the first read. Where it conflicts with the sections below, this section wins.

### Decided

1. **Standalone app first, wallpaper later.** The game is built and released as a normal window. Desktop presence (desktop-layer window, true wallpaper, messenger overlay) becomes the last milestone.
2. **First runnable build: one real villager.** A plain window, a placeholder sprite, a real agent behind it.
3. **Performance target: both machines**, this desktop and a 6 GB laptop, with performance levels that adapt to the machine (below).
4. **Old villagers carry a marker.** A dormant villager untouched for a long time shows a small icon over its head. Clicking it opens a pop-up with its title, summary, last-active date and estimated wake cost, and two buttons: wake with full memory, or wake with a summary.
5. **Art direction is a gate.** Two or three candidate style renders are shown for approval before the asset pipeline is built.
6. **Stack: Electron, TypeScript and PixiJS.** Chosen after the comparison below.

7. **Credentials: API key**, entered by the user in the app's settings. Development otherwise runs on the simulated agent.

### Added after trying milestone 0

8. **Conversation stays visible.** The bubble that opens on click shows the recent conversation and can be scrolled; it does not empty after sending. Double-clicking a villager slides a proper chat window in from the right.
9. **A living, changeable environment.** The world has trees, rocks and streams. Villagers walk through it and change it: chop trees, gather stone, build dams that reroute rivers.
10. **The orchestrator takes instructions.** The user can prompt it ("clear the forest by the pond", "dam the stream"), and it turns that into villager tasks. It is given the full list of things that can be done in the world, and it acts at a frequency the user sets.
11. **It works around the user.** It never undoes what the user placed, and never reassigns a villager that is busy with real agent work.
12. **Wacky villagers.** Looks go well beyond farmers: a knight, a businessman, a caped night hero and so on. Shipped art is original or open-licensed, so no trademarked characters such as Batman are bundled; users can add their own looks locally.
13. **Persona follows the conversation.** A villager's look can be suggested from what its chat is about (a maths chat gets a professor). It is a suggestion the user can override, and it is cosmetic by default: speaking in character is a per-villager switch, because persona prompts can make working agents worse.

14. **A theme guides the world.** The user can give one overarching prompt, such as "medieval village" or "city", that steers world generation, what the orchestrator builds, and which looks villagers get. Kinds of terrain, features and buildings are therefore data the theme selects from, not code. A theme is only as good as the art available for it: medieval suits the open LPC art well, while a modern city needs art we do not have yet.
15. **The orchestrator can make assets.** This is a new, bounded capability and the one exception to "cosmetic plus routing": what it produces is image data that the app validates (size, palette, template) before use; it still gets no file, tool or permission access. Feasible in three levels:
    - composing new looks and props from existing layered parts and palettes (cheap and always consistent);
    - a language model writing small sprites directly as palette-indexed pixel grids on a fixed template (plausible for hats, props and simple tiles; quality will vary and needs a fallback);
    - an optional image-generation service behind an interface, on the user's own key.
    The first two come first. Generated assets are saved locally, marked as AI-made, and never mixed into the repository's credited art.

16. **Pixel-art UI.** Menus, bubbles and the chat window are drawn as chunky pixel-art panels and buttons with pixel fonts, in the spirit of farming-sim and sandbox-game menus but with original artwork. All colours and fonts come from theme variables.
17. **Art style B is approved** (three candidates were rendered and compared): characters composed from the Universal LPC generator's layered parts, on LPC Revised terrain and buildings, using attribution-only parts. Of the generator's 657 parts, 528 are usable under those licences. Known gaps to draw or generate ourselves: a town hall, construction stages, and UI frames.

### Added after the first test on a Mac

18. **Water blocks walking.** Villagers cross water only on bridges (and dams). Bridges are a buildable thing with their own art.
19. **A catalogue of things that can be placed.** Roads, bridges, walls, fences, farm plots, huts and town furniture are data in one list with costs and placement rules. The orchestrator is given that list alongside the action list, and that is how its building work is structured: it picks what to place and roughly where; the app works out the geometry (a road's route, a wall's perimeter, a free spot for a plot) and turns it into a construction site that villagers supply and build.
20. **A working town.** Villagers sow and harvest crops, replant, build walls and roads. The aim is a bustling settlement, not a meadow with a few walkers.
21. **The user can rearrange the world.** In an edit mode, trees, rocks and other things can be dragged to a new place, and things from the catalogue can be placed directly.
22. **Weather.** Rain, storms and fog as world events with visible effects and small consequences (rain helps crops, storms send villagers to shelter).
23. **Missing art may be generated.** Where the open art has no piece for something (a bridge that fits a one-tile stream, wall segments, crops), it is drawn for the project and marked as project-made in the credits.

24. **Anyone can shape the experience.** The app is meant to be open-ended: a user can add their own things to the world, and can ask the orchestrator or an agent to make new, unique assets (a castle, a flag) that then become placeable like the stock ones. Custom assets live in a local library in the app's data folder, never in the repository, and are marked by how they were made.
25. **A map editor.** A pane the user can pull up to place, move and remove things on the map: stock pieces from the catalogue and anything from the custom library.
26. **Quality bar.** Delightful, creative and open-ended, and also polished: smooth movement and transitions, no visual glitches, a clean and consistent code base.

27. **Actions fit their place.** A pickaxe is used at a rock or quarry, fishing happens at water, reading under a tree. Every action has a place rule and a facing rule.
28. **Version 0.2 is about a richer look.** The owner showed a screenshot of a commercial farming game as the feel to aim for, naming: textured ground, richer colour, trees that feel bigger and deeper, and trees turning see-through when a villager is behind them. The project takes those general qualities with its own open and project-made art; it does not copy that game's artwork, layout or interface. Planned: denser and more varied ground with clutter villagers can clear, larger trees drawn in trunk and canopy layers with shadows, canopies that fade when someone walks behind, animated water, swaying foliage, fluttering flags, chimney smoke, and an optional warmer colour grade, all without raising the idle cost.
29. **Pieces have rules for where they belong.** The owner saw a signpost nowhere near a junction and a road doubling back with a strip of grass between, and asked for placement rules in two strengths. A *constraint* refuses a placement (a building needs clear ground in front of its door). A *recommendation* steers and advises: asked to put a piece near somewhere, the planner picks the spot that best meets its rules (a signpost at a junction or road end, a house beside a road, a hay bale by a field, no building where its roof hides the road behind it) and reports what the spot still lacks. An exact placement by the user is held only to constraints. Roads pay for running alongside another road and for each turn, and cut through trees rather than round them. The rules live with the placeables in `packages/sim/src/building/`.
30. **Everything is drawn from one viewpoint, and nothing hides what matters.** The owner pointed out that some buildings had depth (the inn) and others were flat front views (the hut). Every pitched roof is now the same kind: gable end to the viewer, both slopes running back, cut from one source sheet by one helper (`tools/asset-pipeline/lib/roofs.mjs`). Because pictures are much taller than their footprints, the simulation knows what a picture covers: a tree needs room for its crown (`packages/sim/src/world/tree-room.ts`), so trees are not planted, seeded or regrown where they would cover a road or anything built, and finishing a road or building clears natural trees in its way (never the user's); and a building is steered away from spots where its roof hides a road or another building, or where a tall building in front hides it.

Items 9 to 11 move the world simulation and the orchestrator ahead of the remaining villager features in the milestone order below.

### Does standalone-first change the development path?

Not significantly. The game is the same; wallpaper is a host around it (section 4). Deferring it costs nothing later provided four rules hold from the first commit:

1. The game reads the pointer through an interface, never from browser mouse events directly.
2. Text entry goes through one text-input component. In a window it is an inline field; on a wallpaper it becomes a pop-up window.
3. The standalone game uses right-click (context actions) and the scroll wheel (zoom) freely. Each action is defined once as a command, and input bindings are per host, so wallpaper mode, which has neither, binds the same commands to left-click menus and on-screen zoom controls.
4. The renderer can be stopped and resumed at any moment while the simulation and agents carry on.

What deferring does cost: the limits of wallpaper mode (input quirks, the performance floor of an always-on window) are learned late. A one-day throwaway check before the v1 input design is frozen would remove most of that risk.

Reaching you while the window is hidden still matters in standalone mode. For v1 that is a Windows notification plus a taskbar badge. The messenger overlay arrives with desktop presence.

### Revised milestones

| # | Milestone | You can run | Size |
|---|---|---|---|
| 0 | One real villager | A window with one placeholder sprite backed by an agent: prompt it, watch status stream, approve a request, quit, relaunch, resume | M |
| 1 | Art style gate (parallel with 0) | Two or three mock village scenes to choose between | S |
| 2 | Living world | A generated world of trees, rocks and a stream, simulated without a screen: villagers path through it, chop, gather and build dams that reroute water. Then the same world drawn in the app in the approved art style | L |
| 3 | Orchestrator | Prompt the orchestrator and watch villagers carry it out; scripted daily life when it is paused; cloud or local model; play, pause and a frequency setting | M |
| 4 | Villager lifecycle and personas | Spawn, remove, name, customise from wacky looks; persona suggested from the conversation; dormant villagers in huts; old-villager marker and wake pop-up; town register and whistle search | L |
| 5 | Working with several | Trust levels, approval queue, notifications, box-select and fan-out, context sharing, worksites, spend caps | L |
| 6 | Base building and performance levels | The user paints terrain and places paths and buildings; save and load; huts built over time; adaptive performance | L |
| 7 | v1 standalone release | Installer, credits screen, budget met on both target machines | M |
| 8 | Desktop presence | Desktop-layer window and true wallpaper hosts, messenger overlay | M to L |

### Performance levels

Because this will run on other people's machines, the app picks a level automatically and lets the user override it.

| Level | Chosen when | Rendering | Simulation and director | Agents |
|---|---|---|---|---|
| Eco | On battery, battery saver on, integrated graphics, or under 8 GB RAM | 10 frames a second ambient, no water or particle effects, fewer visible villagers | Slow tick; director off or cloud only | 1 to 2 running |
| Balanced | Default on mains power | 20 ambient, 60 while interacting | Normal tick; director event-driven | 4 running |
| Full | Discrete GPU with spare VRAM, mains power, user opted in | 60 throughout, all effects | Faster director cadence; local model allowed | 6 or more running |

Signals: power source and battery saver, GPU type and VRAM, installed RAM, and whether a fullscreen app is in front. A level change takes effect immediately, so unplugging a laptop drops to Eco without a restart.

### Stack comparison: portability and performance

Statements about Linux desktop behaviour are from my own knowledge, not researched this session.

| | Electron + PixiJS | Godot 4 + Node sidecar | Tauri + PixiJS + sidecar |
|---|---|---|---|
| Windows, macOS, Linux as a standalone app | All three, one bundled browser engine everywhere, so it behaves the same | All three | All three, but a different browser engine on each (WebView2, WebKit, WebKitGTK), so three sets of rendering quirks; the Linux one is the weakest |
| Agent runtime on macOS and Linux | Same code. Claude Code also has an OS sandbox there, which native Windows lacks [A10] | Same sidecar | Same sidecar |
| Wallpaper mode on macOS | Custom native code using public APIs | Custom native code | An existing plugin covers it [S4] |
| Wallpaper mode on Linux | Works on X11; on Wayland it depends on the desktop, and GNOME has no supported way | Same | Same; the plugin covers X11 [S4] |
| Idle RAM | About 250 to 350 MB | About 200 to 400 MB reported [S1] | About the same as Electron on Windows, much lower on macOS [S2] |
| CPU and GPU for this game | Negligible in all three; a few hundred pixel sprites is trivial work | Negligible; the fastest renderer, which does not matter at this scale | Negligible |
| Installer | 85 to 200 MB | About 30 MB plus the sidecar | A few MB plus the sidecar |
| Languages | One: TypeScript | Two: GDScript or C#, and TypeScript | Two: TypeScript and some Rust |
| Text input and UI screens | Easiest (HTML) | Adequate, more work | Easiest (HTML) |
| Level and tile editing tools | None built in; we use the free Tiled editor or build our own | Excellent built-in editor | None built in |
| Main risk | RAM floor | Two codebases to keep in step | Engine differences per OS |

The recommendation stays Electron: the cheapest path to all three operating systems, and the only one where the agents and the game share one language. Godot is the better choice only if the game side were the hard part, and here it is not.

### Credentials

Read from Anthropic's legal and Agent SDK pages on 2026-12-05 [A1][A9]:

- An API key costs nothing to hold. Usage is billed per token to the key's owner, separately from any claude.ai subscription. A dormant villager makes no requests and so costs nothing.
- The app runs the Claude Code program underneath either way. The question is only which credentials that program uses.
- A third-party app may not offer claude.ai sign-in itself, route requests through subscription credentials on a user's behalf, or collect, store or relay those credentials.
- The legal page also says the policy does not stop an end user from signing in to the unmodified Claude Code program with their own subscription, including where a product runs or preinstalls it, provided the program is unmodified and no sign-in method is removed.
- The Agent SDK page is worded more strictly for products built on the SDK, and neither page says how a program started by the SDK is treated. Advertised subscription limits also assume ordinary individual use, and several villagers working in parallel would exhaust them quickly.

Consequence for the design: API key is the supported default and the only mode the app sets up. Using an existing Claude Code sign-in untouched is plausibly allowed by the legal page, but should be confirmed with Anthropic before it is offered as a feature. This replaces the stricter wording in section 7. A simulated agent that needs no credentials exists for development and demos.

## 0. How to read this

Every claim that depends on how things work today was researched on the web on 2026-12-05 and carries a source number such as [W1]; the list is in section 15. Three labels show how much weight a claim can bear:

- **Verified**: read in a current primary source (docs, source code, licence text).
- **Inferred**: my reasoning from verified facts. Likely right, not proven.
- **To measure**: nobody has published a trustworthy number; the first milestone has to produce it.

What I checked on this machine, because it changes the plan:

| Item | Found | Consequence |
|---|---|---|
| Windows | 11 Home, build 26200 (25H2) | Uses the post-24H2 desktop layout, so only the newer wallpaper technique applies here |
| Hardware | Desktop board, i5-12400F, RTX 3070 with 8 GB VRAM, 32 GB RAM, no battery | Does not match the brief's "laptop, 6 GB VRAM". I budget for the 6 GB laptop; see open question 1 |
| Ollama | Not on PATH, no install folder, no `~/.ollama` | The brief says it is installed. Same open question |
| Toolchain | Node 15.14, Python 2.7, .NET 8, Git 2.44, Claude Code CLI present | Node must be upgraded to a current LTS before any build |

## 1. Verdict on one page

The product is buildable. The village, the agents and the life simulation are ordinary engineering. The hard part is narrow and sits exactly where you guessed: getting real input into a window that lives at wallpaper level on Windows.

| Part of the idea | Verdict | Why |
|---|---|---|
| Pixel-art village, pathfinding, base building | Easy | Standard 2D game work |
| Villager = persistent agent, spawn, remove, rename, restyle | Easy | The Claude Agent SDK provides sessions, resume and fork [A2] |
| Dormant villagers at zero tokens | Easy, with two catches | No process, no API calls while dormant. Catches: transcripts are deleted after 30 days unless we store them ourselves [A7], and waking a long chat re-reads all of it at full input price [A16] |
| Thinking shown in a bubble | Partly possible | Current Claude models never return raw thinking. Summaries can be requested; the default is nothing [A14]. Tool activity makes a better bubble |
| Typing into a bubble on the wallpaper | Not possible as literally described | A wallpaper-level window cannot take real keyboard focus. A small real window drawn to look like the bubble solves it |
| Run to the cursor and hop | Possible, but incomplete | Only works while the cursor is over visible desktop. When you are working, the desktop is covered. Needs a second channel (section 2, point 1) |
| Drag two villagers together to share context | Easy to medium | Summary swap and cloning are supported operations. "Full transcript copy" into another session is not supported by the SDK [A2] |
| Box-select and group prompt | Easy | Fan-out is a loop. Box-select on a true wallpaper needs desktop icons hidden (section 4) |
| Full local agents with free rein | Possible, risky | No OS sandbox on native Windows [A10]. Free rein means "anything your Windows account can do" |
| Orchestrator life sim, cloud or local, pausable | Easy | Costs cents per day on a small cloud model; a 4B local model fits in 6 GB (section 8) |
| True live wallpaper, interactive | Hard and fragile | Works on Windows 10 through current Windows 11, but rests entirely on undocumented behaviour that Microsoft broke once in 24H2 [W1][W9] |
| 100 to 200 looks from layered parts | Medium | Achievable by combination and palette swaps from one open asset family (section 9) |
| Mixing arbitrary open packs with AI sprites and staying consistent | Not realistic | Works only inside one style family with a locked palette |
| Other providers "per villager later" | Harder than it sounds | Claude Code cannot be routed to non-Claude models [A12]. Other providers need a second, simpler runtime |

## 2. What I would change in the brief

You asked for blunt. These are the places where I think the vision is wrong or incomplete, with what I would do instead.

1. **The wallpaper is the part of the screen you see least while agents work.** Agents finish and ask for approval while you are in an editor or browser, when the desktop is covered and, by your own performance rule, not rendering. A villager hopping on a hidden wallpaper is an approval nobody sees. Add a **messenger overlay**: a tiny always-on-top transparent window in which the villager runs in from the screen edge to your cursor, above your apps, and hops once. The village lives on the desktop; the messenger is how it reaches you. This also makes "runs to my cursor" true everywhere. It stays silent during fullscreen apps and presentations.

2. **Speech bubbles cannot carry what full agents produce.** A coding agent returns diffs, long answers and tool logs. Use the bubble for one line of status ("reading auth.ts", "running tests", a thinking summary) and for short prompts. Clicking the villager opens a proper panel, styled as that villager's journal, with the full transcript, markdown, code blocks, copy and file attach. That panel is a chat view. I do not think it can be avoided, only made secondary.

3. **"Free rein" should not mean unconfined on Windows.** With no OS sandbox, a free-rein villager is one bad command away from your files. Free rein should be scoped to that villager's worksite folder by rule, with a short deny list that no trust level can override (credentials, the app's own data, other villagers' sessions).

4. **"Ask always" should not ask for file reads.** Prompting for every read makes a villager unusable within a minute. Define it as: ask before every write, command and network call; reads inside the worksite are free.

5. **An LLM directing idle villagers every few seconds is mostly decoration.** A scripted needs-and-schedule simulation looks alive for zero tokens. Make that the permanent base layer and use the orchestrator as a slow director that sets goals ("raise a hut by the town hall", "everyone to the pond at dusk") every few minutes or on events. Your guess about pause is right: paused means the director is silent and the scripted layer carries on.

6. **A popup on every drag will get old.** Remember the last sharing choice, default to summary swap, and show the chooser only when a modifier key is held.

7. **"Full transcript copy" is usually a bad trade.** It can cost as much as the whole source chat in input tokens and floods the receiver's context. Replace it with two cheaper things: **clone** (fork the session, giving a second villager with the same memory [A2]) and **hand over the journal** (the transcript as a file the other villager can search when it needs to).

8. **The orchestrator should not build on your layout unasked.** Let it build only inside areas you zone as commons. It never moves or removes anything you placed.

9. **Two hundred looks does not mean two hundred villagers on screen.** Dormant villagers should sleep inside huts (a hut is effectively a folder). Around twenty to thirty are visible at once. That fixes crowding, performance and findability together.

## 3. Feasibility by part

### Villagers

- **Persistent conversation, spawn, remove.** Verified: the Agent SDK stores each session as a transcript on disk, resumes by ID, forks, lists sessions and lets the host read messages [A2]. One agent equals one session ID plus our own metadata row.
- **Dormant at zero cost.** Inferred: a dormant villager has no process and nothing scheduled, so it makes no API calls. Two catches, both verified:
  - Transcripts are swept after `cleanupPeriodDays`, default 30 [A7]. Your example, "the interview prep chat from last month", would already be gone. We must give the SDK an app-owned config directory with retention raised, and mirror transcripts into our own store through the SDK's `SessionStore` adapter [A6].
  - Resuming re-sends the whole conversation. The prompt cache lasts 5 minutes by default for API-key users (1 hour optional, at a higher write price) [A16]. A cold 150k-token chat costs about $0.60 to wake on Opus 5.5 and about $1.20 on Fable 5.2 at November 2026 list prices. The UI should show an estimated wake cost and offer "wake with a summary" (a fresh session seeded with a summary) as the cheap path.
- **Thinking in the bubble.** Verified: no setting returns raw chain of thought. On current models the default display is omitted; `summarized` returns a readable summary [A14]. The SDK can stream partial text as it is produced [A4]. Inferred: thinking summaries stream the same way; this needs a five-minute test in milestone 1.
- **Run over and hop on completion or approval.** Verified: the SDK's `canUseTool` callback can stay pending for as long as the process lives, and a `defer` decision lets the process exit and resume later for very long waits [A5]. That maps cleanly onto "villager waits by your cursor".
- **Naming and look customisation.** Easy. Pure UI over our own data.

### Working with several at once

- **Context sharing.** Three modes, redefined so each has a clear cost:
  - *Summary swap* (default): fork A, ask the fork for a summary, deliver it to B as a message; same in reverse. Uses only documented calls [A2]. Cost: two short turns.
  - *Link while together*: a shared notice board, a notes file both villagers can read and append to while they stand together. Costs nothing until one of them reads it, and you can open it yourself. Unlinking stops access.
  - *Clone or hand over the journal*: replaces full transcript copy (section 2, point 7).
- **Group prompt.** Default: fan out, each villager answers separately (section 10).
- **One process per session.** Verified: two processes on one session can drop messages [A2]. The runtime must enforce a single live process per villager.

### The village

- Tile map, terrain, streams, paths, buildings, pathfinding around the layout: easy.
- "Villagers build huts over time": the simulation owns build progress (work ticks per construction site); the director or a scripted rule decides what and where. No open pack has construction-stage art, so that is drawn by us (section 9).

### The orchestrator

- Fixed action set, cosmetic plus routing, no tools, no permission changes: easy, and the restriction is enforced structurally. The director returns typed intents that are validated against the action list and the world state. It holds no reference to the agent runtime's permission interface.
- Routing suggestions are shown as suggestions you confirm. They never start work on their own.
- Swappable cloud or local model behind one interface: easy (section 8).

## 4. Desktop presence: wallpaper, desktop-layer window, or standalone

### How interactive wallpapers work on Windows today

- **Rendering behind icons.** Verified: the classic method sends the undocumented message `0x052C` to `Progman` so Explorer creates a `WorkerW` window, then re-parents your window into it [W2]. Windows 11 24H2 changed the desktop window tree. On builds from 26100, including this machine, the wallpaper window must instead be a layered child of `Progman`, placed just below `SHELLDLL_DefView`. This comes from Microsoft guidance relayed in Lively's issue tracker, not from public documentation [W1].
- **How it broke.** Verified: 24H2 made wallpaper apps render nothing, and Microsoft held the upgrade back for machines running them until the apps were updated [W9]. Lively rewrote its core for it in September 2025 [W2]. Community projects report the same recipe working on a 26H2 preview build [W16]. Inferred: the technique is stable for now, but needs a watchdog that re-attaches after Explorer restarts, display changes and unlock, and it can break again in any feature update.
- **Mouse input.** Verified: a wallpaper window receives no real mouse input, because the icon layer sits above it. Lively listens with Raw Input and posts synthetic mouse messages to the wallpaper, only while the desktop is the foreground window. It forwards move and left button only; wheel is disabled, and drag is fragile enough to have an open bug where a missed button release swallows the next desktop click [W2][W5]. An MIT-licensed reference project simply polls the cursor position and button state each frame [W4].
- **Keyboard.** Verified: Lively's keyboard forwarding is off by default, hides desktop icons when enabled, cannot send Alt combinations and can duplicate key presses [W2][W14]. Posted key messages bypass dead keys and input method editors entirely [W6]. Inferred: typing accented characters or CJK text into a true wallpaper window does not work in any app.
- **Desktop icons.** Verified: icons are drawn above the wallpaper. Lively does not read their positions and offers a toggle that hides them. The supported way to read icon positions is the shell's `IFolderView` interface [W7].
- **Lively itself.** Verified: GPL-3.0 [W3], so none of its code can go into an MIT or Apache project. Its lead developer handed the project to a company in October 2026, and an issue opened this week alleging the Store build differs from the public source has no reply [W8]. We should neither borrow its code nor depend on it as a host. We write our own attach code (a few hundred lines) from the Microsoft description and the MIT reference [W1][W4].
- **Other friction.** Verified: BattlEye anti-cheat kills Wallpaper Engine on some systems [W11]. Inferred: polling the cursor is the least suspicious input method; global low-level hooks are the most.

### What this means for our input design

We own the renderer, so we do not need Lively's trick of posting fake mouse messages into a browser engine. The platform layer reads the pointer (position and buttons) and hands it to the game as data. The game takes pointer input from an interface with two implementations: real window events in window mode, the platform pointer feed in wallpaper mode. Inferred: this avoids the capture and drag bugs above, because nothing pretends to be a real mouse.

Limits that remain in true wallpaper mode, all to verify in milestone 0:

- Right-click on the desktop opens Explorer's menu. We cannot stop that without a hook, so wallpaper mode uses left-click and a radial menu only.
- The wheel is not visible to polling. Zoom goes on keys or on-screen buttons.
- Dragging on a desktop with icons shown draws Explorer's selection rectangle. Box-select therefore requires icons hidden.
- Typing uses a real pop-up window positioned over the bubble.

### A third option the brief did not list

A **desktop-layer window**: an ordinary borderless top-level window, hidden from the taskbar and Alt+Tab, pinned to the bottom of the window stack. It sits above the desktop icons and below every app. It uses documented window styles only and gets real mouse, wheel, right-click, keyboard focus and IME. Verified: Rainmeter has shipped this for years, including a workaround so "Show desktop" does not hide it [W12][W13] (its code is GPL-2.0, so we reuse the idea, not the code).

If desktop icons are hidden anyway, which true wallpaper mode needs for box-select and typing, the two look the same on screen. The differences are that the desktop-layer window covers icons instead of sitting under them, and needs upkeep around Win+D.

### Comparison

| | True wallpaper | Desktop-layer window | Standalone app window |
|---|---|---|---|
| Build difficulty | High. Undocumented, per-build quirks, watchdog | Medium. Documented styles, z-order upkeep | Low |
| Stack choice | Same for all three | Same | Same |
| Resource use | Same game; must detect coverage itself | Same | Lowest when closed, same when open |
| Mouse | Synthetic. No wheel, no right-click | Real | Real |
| Keyboard, IME | Pop-up window only | Real | Real |
| Desktop icons | Visible above the village; hide them for full interaction | Covered | Unaffected |
| Survives Win+D | Yes | With a workaround | Not applicable |
| Breaks on Windows updates | Has happened once | Unlikely | No |
| macOS port | Public API, but a desktop-level window either takes clicks or passes them [W4] | Same technique | Trivial |
| Install for others | Same installer; anti-cheat and antivirus exposure | Same installer; low exposure | Same installer; none |
| Feel | Agents are the desktop | Nearly identical | A game you open; the "always there" quality is lost |

### One codebase, both modes

Yes. The game never knows which host it is in. A `DesktopHost` interface owns window placement and the pointer feed; the three rows above are three implementations of it. Verified: existing Electron and Tauri wallpaper libraries work exactly this way, attaching and detaching an ordinary window at runtime [S3][S4].

### What I would build first

Keep your first milestone, a wallpaper spike, and widen it: the same scene under true wallpaper and under a desktop-layer window, side by side, with measurements. Then decide. My expectation is that the desktop-layer window becomes the default, true wallpaper ships as an option for people who keep icons visible, and the standalone window exists from day one because it is how the game gets developed and tested.

## 5. Software stack

### Recommendation

| Layer | Choice | Reason |
|---|---|---|
| Language | TypeScript, strict mode, everywhere | The Agent SDK exists for TypeScript and Python only [A1]. One language for simulation, agents and UI means shared types and one test runner |
| Shell | Electron | Agent SDK runs in-process with no sidecar; Chromium version is pinned, so the engine does not change underneath an undocumented wallpaper technique; best per-pixel click-through support for the messenger overlay [W15] |
| Rendering | PixiJS v8 | A renderer only, so the simulation stays headless and testable. Can stop its render loop completely [S5] |
| UI | HTML and CSS over the canvas | Real text inputs with IME, and a customisation screen is quick to build |
| Simulation | Pure TypeScript package, no DOM or Node dependencies | Runs in tests without a screen |
| Villager runtime | Claude Agent SDK (TypeScript) | Section 7 |
| Director model | Anthropic Messages API for cloud; any OpenAI-compatible URL for local | Section 8 |
| Storage | SQLite with full-text search, plus mirrored session transcripts | Hundreds of villagers, search, migrations |
| Secrets | Electron `safeStorage` (Windows DPAPI, macOS Keychain) | Keys never touch the repo or plain config |
| Win32 access | FFI from Node first; a small native addon only if a window procedure is needed | Contributors avoid a C++ toolchain. To validate in milestone 0 |
| Art tooling | LPC generator assets, Pixelorama (MIT), manifest plus CI licence check | Section 9 |
| Tests and CI | Vitest; GitHub Actions on Windows | |
| Packaging | pnpm workspaces monorepo; electron-builder | |

Known costs of this choice, stated plainly:

- **RAM floor.** Chromium costs roughly 250 to 350 MB across its processes before the game does anything. The best published Windows comparison shows Electron and Tauri about equal [S2]. To measure in milestone 0.
- **Installer size** of 85 to 200 MB.
- **Unsigned Windows builds show a SmartScreen warning**, and an EV certificate no longer bypasses it [S9]. True of every stack.

### Alternatives that lost

1. **Godot 4.7 with a Node sidecar.** Best 2D tooling and a tilemap editor. It lost because the simulation would be in GDScript or C# while the agent runtime must be TypeScript: two languages, two test setups and an IPC protocol between them. Text input and rich UI are weaker, its transparent click-through windows have open bug reports, and reported RAM for an empty exported project (200 to 400 MB) is no better than Chromium [S1].
2. **Tauri 2 with PixiJS and a compiled sidecar.** Same renderer code and a far smaller shell. It lost because on Windows the RAM is the same [S2], the agent runtime becomes a separate process to bundle, contributors need Rust, the system WebView2 runtime updates itself underneath us, and click-through is all-or-nothing [S4]. It remains the escape hatch: the simulation and renderer packages will not import Electron, so moving later is cheap.
3. **Native renderer (Bevy, or MonoGame in C#).** Lowest footprint, perhaps a quarter of the RAM. It lost on UI cost: text input, IME, a customisation screen and a transcript panel would all be hand-built, and the contributor pool is small. Bevy also shipped three breaking releases in 2026.

Also rejected: shipping as a wallpaper inside Lively or Wallpaper Engine. Lively cannot pause application wallpapers, forwards limited input, is GPL and has an uncertain future [W2][W8]. Wallpaper Engine is closed and paid.

Why not Anthropic's hosted Managed Agents: they run in Anthropic's cloud sandbox. You want agents acting on your own machine.

## 6. Architecture

### Processes

- **Core** (Electron main, moved to a utility process if the main process ever stutters): simulation, agent runtime, director, persistence, platform services. Keeps running when rendering stops.
- **Village renderer** (one window): a pure view. Receives state updates, sends user commands. Can be suspended at any time without losing anything.
- **Agent subprocesses**: one Claude Code process per awake villager, spawned by the SDK [A11].
- **Auxiliary windows**: text-input pop-up, messenger overlay, villager journal panel, settings.

### Modules

| Package | Owns | Must not know about |
|---|---|---|
| `protocol` | Shared types and schemas: commands, events, snapshots, director intents | Anything else |
| `sim` | World, tile map, villagers, buildings, pathfinding, behaviour state machines, needs and schedules, build queue, deterministic tick with seeded randomness | Rendering, agents, files, the OS |
| `agents` | `AgentProvider` interface and the Claude implementation; session lifecycle; `PermissionBroker` and `TrustPolicy`; `ContextBridge` (summary, notice board, clone); worksites and file leases; spend tracking | The simulation, rendering |
| `director` | `DirectorModel` interface with Anthropic and OpenAI-compatible implementations; world digest builder; intent validator; scripted fallback | Agent permissions, tools |
| `persistence` | SQLite schema and migrations; villager, look and map stores; session archive; search index | Everything above it |
| `platform` | Interfaces: `DesktopHost`, `PointerSource`, `PresenceMonitor` (visible, covered, fullscreen, locked), `PowerMonitor`, `SecretStore`, `TextInputPopup`. Implementations: `win32`, `null` for tests, later `darwin` | Game rules |
| `render` | PixiJS scene: tiles, layered sprite compositor, bubbles, camera, build and customisation UI | Agents, files, the OS |
| `apps/desktop` | Composition root: creates every object, wires them together, owns windows and IPC | |
| `assets`, `tools` | Art, manifest, credits generator, licence check, performance soak scripts | |

### How they talk

```
 render  --commands-->  core bus  --commands-->  sim / agents / director
 render  <--snapshots, events--  core bus  <--events--  sim / agents / director
                                    |
                               persistence        platform (host, pointer, presence, power)
```

- One typed message bus in the core. Commands flow in (user input, director intents), events flow out. Modules never call each other directly; `apps/desktop` wires them by constructor injection, so each can be replaced or faked.
- The simulation is authoritative and ticks slowly (around 5 to 10 times a second). It emits movement plans (a path and timing), and the renderer interpolates between them. That is what allows the renderer to stop while the world continues, or the world to drop to one tick a second while hidden and catch up on return.
- Agents never touch the simulation. An `AgentActivityMapper` turns agent events into simulation intents: thinking means sitting at the desk, a tool call means hammering at the workbench, a permission request means run to the cursor and hop, done means carry a scroll to you.
- The director reads a compact world digest and writes intents. Nothing else.

### Extension points for later scope

- **Other providers**: a second `AgentProvider` implementation. Verified: Claude Code cannot be pointed at non-Claude models [A12], so this is a separate, simpler tool loop with fewer capabilities, not a setting.
- **macOS**: a `darwin` platform package. Nothing else changes.
- **Imports**: an importer writes villagers and archived transcripts through `persistence`.
- **Raids**: a new simulation mode consuming the same villager entities.

## 7. Agent runtime

### Choice

**Claude Agent SDK for TypeScript.** It is Claude Code packaged as a library, which is what "the same things Claude Code can do on my machine" asks for.

| Option | Sessions and resume | Streaming | Permission hooks | Verdict |
|---|---|---|---|---|
| Agent SDK | Built in: resume, fork, list, read [A2] | Partial text events [A4] | `canUseTool`, modes, hooks, rules [A3] | Chosen |
| Headless Claude Code CLI | Same engine | Same events as JSON lines | Flags and a prompt tool | Same capability, but the input protocol is not documented; only useful for a non-Node host |
| Own tool loop on the raw API | Build it yourself | Full control | Build it yourself | Months of rebuilding tools, compaction and permissions. Needed later only for non-Claude providers |

### Authentication and terms

- Verified: Anthropic's Agent SDK documentation says third-party developers may not offer claude.ai login in their products and should use API keys from the Claude Console or a supported cloud provider. Its legal page adds that developers must not collect, store or relay claude.ai credentials [A1][A9]. Your understanding is correct: **bring-your-own API key is the route.**
- Verified, and a trap: if no API key is set, a spawned Claude Code process falls back to whatever login Claude Code already has on the machine, which here would be your subscription [A8]. The runtime must set the key explicitly on every child process and refuse to start a villager without one.
- Verified: the TypeScript SDK and the Claude Code binary are not open source; they are covered by Anthropic's commercial terms [A17]. Depending on them through npm is fine. Whether our installer may bundle the binary is unresolved (open question 13). Until answered, the app locates or downloads it on first run.
- Verified: a third-party product may say "Powered by Claude" but may not use "Claude Code" as a product name [A1].

### Process model

- One Claude Code subprocess per awake villager [A11]. Dormant villagers have none.
- An awake villager with nothing to do for a few minutes has its process closed and is resumed on the next message. To you it never left.
- A cap on concurrently running villagers, default four, configurable. To measure: memory per running agent. The docs suggest sizing for 1 GiB each [A11]; I expect a few hundred MB.
- An app-owned Claude config directory, so villager sessions, settings and retention are separate from your own Claude Code use. Whether a villager also loads your personal Claude Code setup is a per-villager switch (open question 8).

### Trust levels mapped onto the SDK

Verified: the SDK evaluates hooks, then deny rules, then ask rules, then the permission mode, then allow rules, then the `canUseTool` callback [A3].

| Trust level | Implementation |
|---|---|
| Ask always | Default mode plus a hook that sends every write, command and network call to the approval queue. Reads inside the worksite pass |
| Ask for risky only | Edits inside the worksite auto-accepted; our risk classifier decides the rest |
| Free rein | Bypass mode, plus worksite confinement by rule, plus the hard deny list |

The SDK also has an `auto` mode with its own risk classifier [A13]. Whether it works on plain API-key accounts is not confirmed, so the design does not depend on it.

**What counts as risky** (asks under "risky only"):

- Writing, moving or deleting anything outside the villager's worksite.
- Shell commands not on a read-only allow list.
- Recursive or bulk deletion.
- `git push`, force push, `reset --hard`, history rewriting.
- Global package installs, or anything requesting elevation.
- Sending data out: uploads, POST requests, `scp`.
- Reading credential-like files: `.env`, SSH keys, cloud credentials.
- Starting long-lived background processes.
- System settings and the registry.
- MCP tools that have side effects.

**Denied at every trust level**: the app's key store and database, other villagers' session data, Claude Code's own credential files, and any change to permission settings or hooks.

### Stopping two villagers trampling the same files

- **Worksites.** A villager works in a folder you assign, shown in the world as a plot. The default is a private scratch folder per villager.
- **Git repositories.** Each villager on the same repository gets its own git worktree [A15]. Verified hazard: worktrees share one `.git` directory and "always allow" approvals are written to the main checkout [A15], so the app never persists SDK permission suggestions across villagers.
- **Plain folders.** An advisory lease table in the runtime. A pre-write hook checks whether another awake villager has edited that file this session; if so the write becomes an approval request. In the world, the two villagers visibly bump into each other at the plot.
- **No sandbox.** Verified: the SDK's sandbox does not run on native Windows and never covers the file tools [A10]. All confinement here is by rule, not by the operating system. Running agents inside WSL2, where the sandbox works, is a possible later hardening.

### Spend control

Per-villager budget per turn (the SDK has a maximum-budget option), a global daily cap, and a visible running total. Tokens as the village's gold is an obvious fit for the game.

## 8. Orchestrator

### Design

- **Base layer, always on, zero tokens:** each idle villager scores a few needs and picks from the fixed action set: wander, fish at water, sit, chat in pairs, hammer at a construction site, sleep at night by the local clock. Construction progress is simulation state.
- **Director, pausable:** called on events (villager spawned, building placed, task finished) with a minimum gap of 60 seconds and a maximum of 5 minutes. It receives a digest and returns intents such as `{"villager":"mia","action":"fish","target":"pond_2"}`, constrained by a JSON schema whose villager, action and target fields are enumerations of what currently exists. Every intent is then checked against the live world before it is applied.
- **While paused:** the base layer carries on and scripted rules cover growth, such as ringing a town hall with huts. Nothing calls a model.
- **Automatic pause:** when the village is not being rendered, the director is not called either.
- **Routing:** on demand only. When you drop a task on the town hall, the director gets one-line descriptions of candidate villagers and proposes one.

### Token estimate

Assumptions: about 600 tokens of fixed rules, action list and schema; 700 to 1,200 tokens of world digest for 10 to 30 visible villagers; 100 to 250 output tokens with thinking off.

| Cadence | Calls per hour | Tokens per hour | Cost per hour on Haiku 5.5 |
|---|---|---|---|
| Event-driven, typical | about 30 | about 55,000 | under 1 cent |
| Fixed 30 seconds, worst case | 120 | about 250,000 | about 4 cents |

Prices are November 2026 list prices ($0.10 in, $0.50 out per million tokens) and should be re-checked. Because the director only runs while the village is visible and playing, a normal day should cost a few cents.

**My recommendation is cloud by default.** At these prices the local model saves pennies while holding 3 GB or more of VRAM all day.

### Local models on 6 GB of VRAM

Verified from the Ollama library pages and model cards unless marked.

| Model (Ollama tag) | Download | VRAM at 4k to 8k context | Licence | Notes |
|---|---|---|---|---|
| `qwen3.5:4b` | 3.3 GB | about 3.1 to 3.6 GB | Apache 2.0 | First choice. Run with thinking off [M1] |
| `phi4-mini` | 2.5 GB | about 3.5 GB (inferred) | MIT | No thinking mode, so it avoids the bug below [M2] |
| `granite4.1:3b` | 2.1 GB | about 3 GB (inferred) | Apache 2.0 | Smallest sensible fallback [M3] |
| 8B and 9B models | 5.2 to 6.6 GB | over 6 GB with context | | Do not fit beside a desktop and a game |

- **Structured output.** Verified: Ollama's `format` parameter accepts a JSON schema, and it also works through the OpenAI-compatible endpoint [M4][M6]. A long-running bug made thinking models ignore the schema when thinking was off; it was fixed in mid-2026 [M5]. Require a recent Ollama, validate every response and retry once.
- **A schema guarantees shape, not sense.** Verified: a 2026 study of small models found strict schemas give 100% valid output while wrong-but-valid answers rise sharply [M10]. This is why every intent is re-checked against the world.
- **Speed.** Inferred from estimator sites and community runs: 40 to 70 tokens a second for a 4B model, so 2 to 7 seconds per director call. Acceptable at this cadence.
- **Risk.** If the model, the compositor and the game together pass 6 GB, the Nvidia driver silently spills into system RAM and everything slows. No published frame-time data exists for this case. To measure.
- **One interface.** Verified: Ollama, llama.cpp's server and LM Studio all accept an OpenAI-style chat call with a JSON schema [M6][M8][M9]. The setting is a base URL plus a model name, so it can point at another machine on your network. Three things differ per backend and need small adapters: turning thinking off, context size and keep-alive.
- **Remote host.** Verified: Ollama listens on localhost by default; `OLLAMA_HOST=0.0.0.0:11434` exposes it, and it has no authentication, so it must stay on the local network [M7].

## 9. Art

### What can legally ship in a public repository

Verified by reading the licence pages:

| Source | Offers | Licence | Usable? |
|---|---|---|---|
| Universal LPC Spritesheet Generator | Layered characters, six body types, many animations, per-asset credits | Per asset: CC0, OGA-BY, CC-BY, CC-BY-SA, GPL | Yes, with attribution [R1] |
| ElizaWy "LPC Revised" | Characters, seasonal terrain, cliffs, water, walls, roofs, fences, bridges | CC-BY 3.0 or OGA-BY 3.0 | Yes, attribution only [R2] |
| Kenney, Ninja Adventure | Town tiles, characters | CC0 | Legally yes; wrong pixel scale to mix with LPC [R5] |
| Sprout Lands, Cozy People, Cozy Farm, Cute Fantasy, Mana Seed, LimeZu, Tiny Swords | The packs most Stardew-like games use | Custom; redistribution forbidden even if modified | **No** [R4][R10] |

The LPC family is the only open ecosystem that covers what you need: layered parts, a fishing rod animation, a hammer animation, idle, walk in four directions, jump, plus matching terrain and structures [R1][R2].

Honest note on style: LPC uses 64 pixel character frames on 32 pixel tiles and reads as a classic RPG. It is not the Stardew look, which is 16 pixel tiles with squat characters. Matching Stardew's proportions with open-licensed layered parts would mean drawing a base set ourselves, a large art project. I recommend LPC for v1, leaning on the brighter LPC Revised palette.

### Licensing mechanics

- Verified: under CC BY-SA 3.0, share-alike binds adaptations of the art; a collection that merely includes the art beside other work is not an adaptation [R3]. Inferred, and the community consensus: the code stays MIT and the art keeps its own licence, stated in a separate notice.
- To keep things simple, use only the CC0, OGA-BY and CC-BY subset. The generator has a licence filter, and its male, female, teen and child bodies plus the rod and hammer are available under those terms [R1]. To check: how many hair and outfit parts survive that filter.
- Attribution is mandatory: author, licence and source for every part. The generator's own repository fails its build when a part lacks licence data [R1], and we copy that rule: a manifest entry per asset, a CI check, and a generated CREDITS file reachable from inside the app.

### Animation set per villager

| Need | Source |
|---|---|
| Idle | LPC idle |
| Walk, four directions | LPC walk |
| Work | LPC hammer tool animation; hoe, axe and watering can also exist |
| Fish | LPC rod tool animation |
| Hop | Done in code: a short vertical offset with squash. Free, and works for every look |

### Can open packs and AI sprites stay consistent?

- Across different pack families: no. Mixed pixel density, perspective and outline style are the common failures, and only palette can be fixed automatically.
- Within the LPC family with a locked palette: yes, for some parts.
  - Verified: tools exist that spread a part drawn in a few poses across every animation frame and recolour by palette mapping [R8].
  - Inferred: AI generation suits hair, hats and props, which need only four directional images that are then spread mechanically. Torso and leg clothing deform on every frame, and that is where AI drift shows. Draw or hand-fix those.
  - I found no established workflow for generating LPC-compatible parts with AI. This would be new ground, to prove on five parts before relying on it.
- Verified: the US Copyright Office's position is that purely prompt-generated images are not protected by copyright [R7]. Inferred: label AI parts in the manifest as AI-generated and offer them as CC0. Disclosure is becoming an expected norm on asset platforms.

### Tooling for 200 looks

- Reach 200 by combination and palette ramps, not by drawing 200 outfits. Six bodies, a few dozen hair and outfit parts and the generator's recolour ramps give thousands of combinations.
- Compose layers at runtime into one cached texture per villager, and recolour by palette ramp at compose time. Do not pre-bake 200 full sheets.
- Manifest per part: layers with draw order, body types supported, animations covered, palette material, author, licence, source URL, and human or AI origin.
- Editors: Pixelorama (MIT) in the open workflow. Verified: Aseprite's licence forbids redistributing builds [R9], so it must not be built in public CI; contributors may use their own copy and commit PNGs.
- Art we must make ourselves: construction stages for buildings, a town hall, and UI frames.

## 10. Finding things, group prompts

### Finding one villager among hundreds

- **Huts as folders.** Dormant villagers sleep in huts, and huts cluster into districts by worksite or topic. A lit window means recent activity.
- **The town register.** A book at the town hall: a searchable list of every villager with name, auto-generated title and summary, last active date, worksite and spend. Backed by full-text search across names, summaries and transcripts.
- **The whistle.** A search box on a hotkey. As you type, matching villagers step out of their huts and wave, and the camera pans to the best match. "Interview prep" should find last month's chat in two seconds.
- **Ask the town.** Later: a natural-language query answered by the director over the register.

Each dormant villager keeps a short summary and a title, written once when it goes dormant, so search and hover never need to wake it.

### Group prompt default

**Fan out.** Each selected villager receives the prompt in its own session and answers separately; results arrive as each finishes.

- It is predictable in cost, runs in parallel, and cannot create loops of agents talking to each other.
- It matches the common use: ask three specialists the same question and compare.

Collaboration is an explicit second mode, a **council**: you pick or accept a lead, the others answer first, and the lead receives their answers and writes one result. One extra turn, bounded cost.

## 11. Performance

### Budget

Targets for the app's own process tree, excluding agent subprocesses. CPU is a share of all cores.

| State | CPU, average | GPU | RAM |
|---|---|---|---|
| Hidden: desktop covered, fullscreen app, locked or display off | under 0.2% | 0%, render loop stopped | 300 MB or less |
| Desktop visible, ambient | 1.5% or less | 5% or less; under 150 MB VRAM | 350 MB or less |
| Interacting: dragging, building | 5% or less | 15% or less | 400 MB or less |
| Each running villager | Its own subprocess; to measure | none | To measure |
| Each dormant villager | 0 | 0 | 0 |

The RAM line is the honest weak spot of the chosen stack. If milestone 0 shows it cannot be met, the options are to accept it or move to a native renderer, which costs months of UI work.

### How it stays inside the budget

- **Adaptive frame rate.** Pixel art animates at 8 to 12 frames a second. Render at about 20 while ambient and 60 only while the pointer is interacting. No frames at all when nothing is moving.
- **Stop, do not throttle, when hidden.** Verified: a Chromium window parented at wallpaper level is never told it is covered [S3][S7], so the platform layer detects it:
  - coverage by walking visible windows against the monitor area, as Lively does [W2];
  - fullscreen and presentation state from `SHQueryUserNotificationState` [W10];
  - lock and remote sessions from session-change notifications [W10];
  - display off, AC or battery, and battery saver from power-setting notifications [W10].
- **On battery:** ambient drops to 10 frames a second, the director pauses, and a setting can stop rendering entirely.
- **Hybrid-graphics laptops:** request the power-saving GPU and confirm the discrete GPU sleeps. To measure.
- **Simulation:** state machines and A* on a tile grid at 5 to 10 ticks a second, about one tick a second while hidden.

### How to measure

A scripted soak test in `tools/`, run for ten minutes in each state: hidden, ambient, interacting, one agent streaming. It samples Windows performance counters for the whole process tree:

- CPU: `\Process(*)\% Processor Time`
- GPU: `\GPU Engine(pid_*)\Utilization Percentage`
- VRAM: `\GPU Process Memory(pid_*)\Dedicated Usage`
- RAM: private working set, summed

Results go to CSV and a table committed under `docs/perf/`, so every milestone is compared with the last. On a laptop, add a one-hour battery-drain comparison with and without the app.

## 12. Milestones

Each ends in something you can run. Sizes are relative: S, M, L.

| # | Milestone | You can run | Proves | Size |
|---|---|---|---|---|
| 0 | Desktop presence spike | One sprite walking on your desktop in two modes (true wallpaper, desktop-layer window), with a text bubble you can type into, pausing when covered | The input design, the performance floor, which host is the default. Written up in `docs/spike-m0.md` with numbers | M |
| 1 | One real villager spike | The same sprite backed by a real agent: prompt it from the bubble, watch status stream, approve a permission request after it runs to your cursor, quit, relaunch, resume | SDK inside Electron, key isolation, resume, thinking summaries, memory per agent | M |
| 2 | Walking skeleton | A small fixed village in a standalone window and on the desktop, from one codebase with the module boundaries of section 6, tests, CI, README | The architecture | L |
| 3 | Villager lifecycle | Spawn, remove, name, customise from ten looks; dormant villagers sleep in huts; town register and whistle search | The art pipeline end to end; persistence | L |
| 4 | Working with several | Trust levels, approval queue, messenger overlay, box-select and fan-out, context sharing, worksites with worktrees and leases, spend caps | The multi-agent safety model | L |
| 5 | Base building | Paint terrain and streams, place paths and buildings, save and load; villagers path around it; huts get built over time | The build mode | L |
| 6 | Life and the director | Scripted daily life; director on cloud or a local URL; play and pause; token meter | Orchestrator cost and feel | M |
| 7 | v1 release | Installer, start with Windows, multi-monitor and DPI checked, performance budget met, credits screen | Shippable | M |

On ordering: I agree the first milestone should be the wallpaper spike. I would change two things. Test both desktop modes in it, since the cheaper one may turn out to feel identical. And run a second spike on the agent runtime straight after, before any architecture is built, because it is the second-riskiest piece and independent of the first.

## 13. Later-scope checks

- **Importing claude.ai chats.** Verified: you are right. The only API that lists claude.ai conversations is the Compliance API, restricted to Enterprise organisations with a special key [E2]. For individuals the route is Settings, Privacy, Export data: a ZIP sent by an emailed link that expires in 24 hours. It contains conversations and account data, but not uploaded files or artifact contents [E1]. The JSON layout is not documented by Anthropic; community write-ups describe a `conversations.json` array of conversations and messages [E3], so an importer must parse defensively.
- **What an imported chat can be.** The SDK cannot create a session from a foreign transcript [A2]. An imported villager is a fresh session seeded with a summary, with the original transcript kept searchable in its journal.
- **Do not scrape.** Verified: browser extensions that pull chats use an undocumented internal endpoint with your session cookie, and Anthropic's consumer terms prohibit automated access outside the API [E4].
- **An easier win.** Verified: your existing Claude Code sessions are local files under `~/.claude/projects/`, resumable by ID [E5]. Importing those as villagers is small work and could come soon after v1. They are subject to the same 30-day cleanup, so import copies them.
- **Other providers, macOS, raids:** covered by the extension points in section 6.

## 14. Open questions

### Needed before milestone 0

1. **Which machine is the target?** This PC is a desktop with an RTX 3070 (8 GB) and no Ollama I can find; the brief describes a 6 GB laptop with Ollama. Is the laptop a second machine?
2. **Stack sign-off:** Electron, TypeScript and PixiJS, accepting roughly 300 MB of RAM as the floor?
3. **Desktop icons:** may the app hide them while the village is active and restore them on exit? Full interaction in true wallpaper mode needs this.
4. **Host mode:** if the spike shows the desktop-layer window looks the same and handles input better, is that acceptable as the default, with true wallpaper as an option?
5. **Which monitor?** I recommend one chosen monitor for v1, not a world spanning several.
6. **Name and code licence:** the brief says Agent Village, the folder says AgentVerse. MIT or Apache-2.0 for code? I suggest MIT.

### Needed before milestone 1

7. **Villager defaults:** model (I would default to Opus 5.5, selectable per villager), trust level (I suggest "ask for risky"), concurrent cap, daily spend cap.
8. **Should villagers inherit your own Claude Code setup** (instructions, MCP servers, skills), or start clean?
9. **Where villagers work by default:** a private scratch folder each, with real folders assigned explicitly?
10. **"Ask always" excluding reads** inside the worksite: agreed?

### Needed later

11. **Art direction:** is the LPC look acceptable for v1, restricted to the attribution-only subset, with AI-made parts disclosed?
12. **Notifications while the desktop is covered:** is the messenger overlay acceptable? Windows toasts too?
13. **Bundling Claude Code:** fine for v1 to require or download it on first run while I draft a question to Anthropic about redistribution?
14. **Context sharing as redefined** (summary, notice board, clone and journal handover) and **group prompts** defaulting to fan-out: agreed?
15. **Director default:** cloud Haiku 5.5, local optional? And may it build only in zoned commons?

## 15. Sources

All read on 2026-12-05.

### Windows wallpaper

- [W1] Microsoft guidance on the 24H2 desktop layout, relayed in Lively issue 2074: https://github.com/lively-community/lively/issues/2074#issuecomment-2649742444 and https://github.com/lively-community/lively/issues/2074#issuecomment-3253799666
- [W2] Lively source: attach, input forwarding, pause logic: https://github.com/lively-community/lively/blob/core-separation/src/Lively/Lively/Core/WinDesktopCore.cs ; release notes: https://github.com/lively-community/lively/releases/tag/v2.2.0.0
- [W3] Lively licence (GPL-3.0): https://github.com/lively-community/lively/blob/core-separation/LICENSE
- [W4] LuminWallpaper, MIT reference for Windows and macOS: https://github.com/jensroth-git/LuminWallpaper
- [W5] Lively drag and capture bug: https://github.com/lively-community/lively/issues/3322
- [W6] Why posted key messages are not real input: https://devblogs.microsoft.com/oldnewthing/20050530-11/?p=35513
- [W7] Reading desktop icon positions the supported way: https://devblogs.microsoft.com/oldnewthing/20130318-00/?p=4933
- [W8] Lively handover and the open source-mismatch issue: https://github.com/lively-community/lively/issues/3297 and https://github.com/lively-community/lively/issues/3353
- [W9] 24H2 upgrade hold for wallpaper apps: https://www.theregister.com/2025/04/14/windows_11_24h2_hold/
- [W10] Presence and power APIs: https://learn.microsoft.com/en-us/windows/win32/api/shellapi/ne-shellapi-query_user_notification_state , https://learn.microsoft.com/en-us/windows/win32/api/wtsapi32/nf-wtsapi32-wtsregistersessionnotification , https://learn.microsoft.com/en-us/windows/win32/power/power-setting-guids
- [W11] BattlEye and Wallpaper Engine: https://help.wallpaperengine.io/en/crash/battleye.html
- [W12] Rainmeter window positions: https://docs.rainmeter.net/manual/settings/skin-sections/
- [W13] How Show Desktop works: https://devblogs.microsoft.com/oldnewthing/20040527-00/?p=39153
- [W14] Lively interaction guide: https://github.com/rocksdanister/lively/wiki/Web-Guide-IV-:-Interaction
- [W15] Electron per-region click-through: https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions
- [W16] Same technique on a 26H2 preview build: https://github.com/77worldd/Intonaco/pull/5

### Agent runtime

- [A1] Agent SDK overview (auth rule, branding): https://code.claude.com/docs/en/agent-sdk/overview
- [A2] Sessions: https://code.claude.com/docs/en/agent-sdk/sessions
- [A3] Permissions: https://code.claude.com/docs/en/agent-sdk/permissions
- [A4] Streaming output: https://code.claude.com/docs/en/agent-sdk/streaming-output
- [A5] User input and approvals: https://code.claude.com/docs/en/agent-sdk/user-input
- [A6] Session storage adapter: https://code.claude.com/docs/en/agent-sdk/session-storage
- [A7] Session files and cleanup: https://code.claude.com/docs/en/sessions
- [A8] Authentication precedence: https://code.claude.com/docs/en/authentication
- [A9] Legal and compliance: https://code.claude.com/docs/en/legal-and-compliance
- [A10] Sandboxing: https://code.claude.com/docs/en/sandboxing
- [A11] Hosting and process model: https://code.claude.com/docs/en/agent-sdk/hosting
- [A12] Gateways and non-Claude models: https://code.claude.com/docs/en/llm-gateway
- [A13] Permission modes, auto mode: https://code.claude.com/docs/en/permission-modes
- [A14] Thinking display: https://platform.claude.com/docs/en/build-with-claude/thinking
- [A15] Worktrees: https://code.claude.com/docs/en/worktrees
- [A16] Prompt caching in Claude Code: https://code.claude.com/docs/en/prompt-caching
- [A17] TypeScript SDK licence: https://raw.githubusercontent.com/anthropics/claude-agent-sdk-typescript/main/LICENSE.md

### Stack

- [S1] Godot empty-project memory report: https://forum.godotengine.org/t/default-memory-usage-concerns-200mb-400mb-for-empty-project/129801
- [S2] Tauri and Electron memory on Windows: https://github.com/tauri-apps/tauri/issues/5889
- [S3] electron-as-wallpaper and its issues: https://github.com/meslzy/electron-as-wallpaper
- [S4] tauri-plugin-wallpaper: https://github.com/meslzy/tauri-plugin-wallpaper
- [S5] PixiJS render loop: https://pixijs.com/8.x/guides/concepts/render-loop
- [S7] Chromium occlusion tracking on Windows: https://chromium.googlesource.com/chromium/src/+/master/docs/windows_native_window_occlusion_tracking.md
- [S9] SmartScreen and signing: https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation

### Local models

- [M1] Qwen 3.5 4B: https://ollama.com/library/qwen3.5:4b and https://huggingface.co/Qwen/Qwen3.5-4B
- [M2] Phi-4-mini: https://ollama.com/library/phi4-mini
- [M3] Granite 4.1: https://ollama.com/library/granite4.1
- [M4] Ollama structured outputs: https://docs.ollama.com/capabilities/structured-outputs
- [M5] Schema ignored with thinking off (fixed): https://github.com/ollama/ollama/issues/14645
- [M6] Ollama OpenAI compatibility: https://docs.ollama.com/api/openai-compatibility
- [M7] Ollama FAQ (host, keep-alive): https://docs.ollama.com/faq
- [M8] llama.cpp server: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
- [M9] LM Studio structured output: https://lmstudio.ai/docs/developer/openai-compat/structured-output
- [M10] Schema constraints and wrong-but-valid answers: https://www.alphaxiv.org/abs/2605.26128

### claude.ai data

- [E1] Export your Claude data: https://support.claude.com/en/articles/9450526-export-your-claude-data
- [E2] Compliance API: https://platform.claude.com/docs/en/manage-claude/compliance-api-access
- [E3] Community description of the export format: https://portable-ai-memory.pages.dev/providers/anthropic/
- [E4] Consumer terms: https://www.anthropic.com/legal/consumer-terms
- [E5] Claude Code local files: https://code.claude.com/docs/en/claude-directory

### Art

- [R1] Universal LPC Spritesheet Character Generator: https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator
- [R2] ElizaWy LPC Revised: https://github.com/ElizaWy/LPC
- [R3] CC BY-SA 3.0 legal code: https://creativecommons.org/licenses/by-sa/3.0/legalcode
- [R4] Packs that forbid redistribution: https://cupnooble.itch.io/sprout-lands-asset-pack , https://shubibubi.itch.io/cozy-people , https://kenmi-art.itch.io/cute-fantasy-rpg , https://limezu.itch.io/moderninteriors , https://pixelfrog-assets.itch.io/tiny-swords
- [R5] Kenney licence: https://kenney.nl/support
- [R7] US Copyright Office on AI output: https://www.copyright.gov/newsnet/2025/1060.html
- [R8] lpctools: https://github.com/bluecarrot16/lpctools
- [R9] Aseprite EULA: https://raw.githubusercontent.com/aseprite/aseprite/main/EULA.txt
- [R10] Mana Seed licence: https://selieltheshaper.weebly.com/user-license.html

### Not confirmed anywhere

These gaps matter and are carried into the milestones:

- Real idle CPU, GPU and RAM for any candidate stack on Windows 11.
- Memory per running Claude Code subprocess.
- Whether a desktop installer may bundle the Claude Code binary.
- Whether the SDK's `auto` permission mode works on API-key accounts.
- Whether thinking summaries arrive as stream events in the TypeScript SDK.
- Explorer's behaviour for drag and right-click over a wallpaper window with icons hidden.
- How a bottom-pinned window behaves with Win+D and virtual desktops on build 26200.
- Frame-time impact of a local model sharing a 6 GB GPU with the game.
- How many LPC hair and outfit parts are available under attribution-only licences.
- OpenGameArt pages could not be fetched, so licences of individual assets hosted there are unchecked.
