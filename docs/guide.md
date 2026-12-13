# AgentVerse guide

AI agents as villagers in a top-down pixel-art village, instead of in chat windows.

Chat windows are a dull way to live with agents. AgentVerse puts each agent in a small world as a villager: you look down on the village, your cursor is your presence in it, and the villagers come to you when they need something. A villager you are talking to is a real agent, a model on your own computer (conversation only) or a free simulated one; when it is not working for you, it chops wood, fishes and wanders like everyone else.

Today it runs as a standalone desktop window. Running as a live wallpaper is planned, not built.

![The village from above: a cobbled street with a town hall, an inn and stone huts along it, lamp posts, a signpost at the junction, a fountain, a river with a wooden bridge, and villagers walking about.](images/village-overview.png)

The picture shows the sample town from the browser preview (`?scenario=city`, see [Commands](#commands)), not what a new world starts with.

## Contents

- [What you can do today](#what-you-can-do-today)
- [Library](#library)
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

The app generates a 72 by 45 tile world of forest, rocks, meadows and a stream, with eight villagers living in it. Up to 24 can live there. Each villager wears one of 16 looks. A new world has no roads or buildings: you lay out a town with the map editor, or ask the orchestrator to.

**Talk to villagers.** Click a villager to open a conversation bubble over its head and type a prompt. Double-click for the full chat window, which slides in from the right. Each villager keeps its own conversation.

![Bram's conversation bubble, floating below him: no messages yet, a prompt field reading "Ask Bram...", and an "Open chat" link.](images/conversation-bubble.png)

**Choose what answers.** Each villager runs on one of four agents, set per villager in its Settings:

| Provider | What it is | Needs |
|---|---|---|
| Simulated | A built-in pretend agent that replies and pretends to use tools. The default for a new villager | Nothing: free and offline |
| Claude | A real Claude agent that can read and change files in its workspace, under the [trust levels](#trust-levels) | Your Anthropic API key |
| GPT | Text conversation through OpenAI’s API | Your OpenAI API key |
| Local model | Conversation only, with a model on your own computer, through any OpenAI-compatible server. Presets for Ollama, the llama.cpp server and LM Studio, or another address | A model running on that server |

Choose a model from the drop-down. Use Refresh to ask the provider or local server for a fresh list. Choose Other… to enter a model name yourself. A saved model stays selectable even if the list does not include it.

A GPT villager can talk and remembers its last 20 exchanges. It cannot read or change files, run commands or start helpers. OpenAI bills API usage to the owner of the key.

A local-model villager can talk, but it has no tools: it cannot read or change files, run commands or start helpers, and it is told to explain that instead of pretending. The app keeps its last 20 exchanges and sends them with each new prompt. It sends no API key, so a server that demands one refuses the request. If the server sends nothing for 60 seconds, the turn fails with a message.

**Approve what agents want to do.** When an agent wants to do something its trust level does not allow on its own, the villager walks over to your cursor and hops, and its bubble shows the request with Allow and Deny. A villager with a finished answer also comes to you. See [Trust levels](#trust-levels) for what needs approval.

**See helpers as ghosts.** When a villager's agent starts a helper (a subagent), a small pixel-art ghost slips out of the villager and floats around it. Hover the ghost to see the helper's title, its type if it has one, how long it has been running and its latest few actions; before it has done anything the card says "Getting started…". Clicking a ghost does what clicking its villager does. At most three ghosts are drawn, for the three oldest helpers, and the third carries a "+N" tag for the rest. When a helper finishes, its ghost hops back into the villager. Ghosts last only as long as the turn and are not saved. With your system's reduced-motion setting on, they stay put and appear and vanish at once. The simulated agent starts two pretend helpers when a prompt contains "delegate" or "subagent", and the browser preview opens with them already out at `?scenario=subagents`.

**Pick villagers up and put them down.** Drag a villager to carry it; a green outline shows the tile it will land on. Dragging near the window edge scrolls the view. An idle villager carries on with village life where you put it. A villager whose agent is working stays there and works on that spot until the turn ends. Escape while carrying puts it back where it was.

![A villager in a wide-brimmed hat being carried over grass, with a green square on the ground under it marking where it will land.](images/carrying-a-villager.png)

**Share context between villagers.** Carry a villager and let go over another one, and a "Share context" bubble opens between them with three choices: the one you carried tells the other, the other tells the one you carried, or both ways. The carried villager is put down on a free tile beside the other. A choice that cannot work is still shown, greyed, with the reason in plain words under it (for example when that villager has no conversation yet). Escape or a click elsewhere closes the bubble without sharing.

Sharing calls no model. The app writes a plain-text briefing from the teller's saved conversation: the first prompt, then the most recent exchanges, newest last, each as what you typed and the villager's final answer. Tool activity, permission requests and status lines are left out. The briefing is at most 2,000 characters, a long prompt is cut to 300, and older exchanges are dropped first. It is held for the listener; after a successful share a toast confirms it and the listener's conversation opens showing "Has context from" and the teller's name, with a cross to discard it. The next prompt you send that villager carries the briefing in front of your text, and then it is cleared. The chat window shows only what you typed, plus short lines saying that context was shared and later used. A villager holds at most three briefings, and a newer one from the same teller replaces the older. Sharing is refused while the listener is busy with a task; a refusal or unexpected error always shows as a toast.

**Give work in the world.** Right-click a villager for its menu: Chat, Settings, Stop (stops its agent's turn), village tasks such as Chop wood, Gather stone, Go fishing, Pick berries and Plant a sapling, pastimes such as Read under a tree, Sit on a bench and Watch the water (offered only where there is a place for them), and Stop what it is doing (cancels its village task). Right-click a tree, rock, quarry, bush, stump, dam, bench, well, water or open ground to have the nearest free villager do something there: chop it, mine or quarry it, fish, build a dam, remove a dam, plant a sapling, clear a stump, pick berries, read, sit, draw water, or just go there. Dams reroute the stream. Two villagers can sit side by side on a bench, approaching it from the front when space is free. Up to four can sit around a campfire for free, or a villager can spend two wood on a temporary fire that goes away when they leave. A villager busy with agent work is not available for village tasks.

**Direct the village from the town hall.** Press `T` or click the Town hall button. The Orchestrator tab has the register and planning controls. The Settings tab holds the shared Anthropic and OpenAI keys. The Town hall remembers the selected tab while the app runs. Below the town register (described further down), give the orchestrator a plain-language instruction such as "dam the stream and replant the forest", and it turns that into villager tasks. With an instruction standing, the orchestrator makes a plan, waits for the villagers to finish it, then looks again for the next step until the instruction is done or you remove it. The pace sets a separate regular look for when no plan is in progress, from every 15 seconds to every hour, with every minute as the default. You can also set a theme (one overarching prompt), play or pause it, and see its token usage. It starts paused. While paused, villagers follow their own scripted routines. Never means the orchestrator is off: no planning, no model calls, no cost; choose another pace to turn it back on.

![The Town hall panel on the right of the window. The orchestrator is playing on a one-minute cadence with the scripted planner. The standing instruction is "dam the stream and replant the forest", and the latest plan has Lena chopping wood for the dam and Otto, Theo and Rosa planting saplings.](images/town-hall-panel.png)

The screenshot was taken before the town register was added, so it shows only the orchestrator's part of the panel.

Each call describes the current village in text, including a character grid of the whole map with tile coordinates. The model gets no picture.

The orchestrator has four interchangeable "brains":

| Brain | What it is | Needs |
|---|---|---|
| Scripted planner | A built-in keyword planner. The default | Nothing: free and offline |
| Claude | Anthropic's API; default model `claude-haiku-5-5` | Your Anthropic API key |
| GPT | OpenAI’s API, using a model that supports structured replies | Your OpenAI API key |
| Local model | Any OpenAI-compatible server. Presets for Ollama, the llama.cpp server and LM Studio, or another address | A model running on that server |

The orchestrator only chooses villager tasks and pieces to place from fixed lists: the action list, and the list of pieces under "Buildings and town pieces" below, with up to three placements per plan. The scripted planner finds the pieces by name in your instruction. It has no tools, no file access and no say over agent permissions. It never reassigns a villager that is busy with your work.

**Keep the town register.** The Town hall panel starts with the register, and the orchestrator's controls follow it. The register lists everyone who lives in the village, the most recently active first. A row shows the villager's name, what it is doing (Working, Waiting for you, Has an answer, Asleep or Idle) and the title of its conversation, or "No conversation yet". Clicking a row does what clicking the villager does. Click the portrait to choose another look. Click the title to rename it: Enter saves, Escape cancels, and an empty title goes back to the automatic one. The automatic title is the first sentence of the first prompt, cut to 48 characters; a title you type can be up to 80 and is never replaced. A line under the list says how many villagers live here.

The **New villager** button moves someone in with the next unused name, on the simulated agent, wearing a look nobody else wears while one is free. At most 24 villagers live in the village; past that the app refuses and says why. The cross on a row removes that villager after asking. It is refused for the last villager and for one that is in the middle of a task (working, or waiting for you). A removed villager leaves the world, and its profile and conversation move to an `archived` folder inside the app's data folder. Nothing is deleted, and its workspace folder stays where it was. The app has no way to bring an archived villager back.

**Find a villager.** The search bar at the top of the window looks through villager names, chat titles and every message in their chats as you type (from two letters). Each match gets a gold arrow bobbing over its head in the village, and the list under the bar shows the name or the line that matched. Picking a result moves the view to that villager; if it was a chat match, the chat opens at the first matching message. `Ctrl+F` (or `/`) puts the cursor in the bar and Escape clears it.

**Import chats.** The register's **Import chats** button replaces the list with a view that has two tabs and a search box. Importing moves in a new villager the same way New villager does, so it counts toward the 24. The villager runs on Claude, so talking to it needs your API key, but listing and importing do not. Its chat shows up to the 300 most recent messages of the original, which are what was typed and the text of the replies, and takes the original's title. A chat already in the village, living or archived, is marked "Already here" and cannot be imported twice.

- **Claude Code on this computer** lists the sessions Claude Code saved, newest first, up to 200 (a note says when there are more). Claude Code's folder is `~/.claude`, or the folder named by `CLAUDE_CONFIG_DIR` when that is set. In it the app lists the `projects` folder and the folders inside it, and reads only files named `<session id>.jsonl` directly inside those folders, where the id is a UUID. It reads nothing else there: not settings, history, credentials or any other file. It never writes to, changes or deletes anything in that folder. Every path is resolved and refused unless it lands exactly at `projects/<folder>/<session id>.jsonl` inside that folder, so a symbolic link that points out of it is refused. From a transcript it keeps the working folder, a title, what you typed and the text of Claude's replies. Tool calls and results, thinking, helper-agent lines and Claude Code's own command and reminder text are skipped, and the text is not logged. A transcript over 50 MB is listed, but only its first 200 lines are read, and its message count says "at least".
- **claude.ai export** reads one file that you choose with the system's file dialog: the `conversations.json` from a claude.ai data export. Request the export in claude.ai, extract the zip and choose that file. A zip, a file larger than 200 MB and a file inside the Claude Code folder are refused. Conversations with no messages are left out, and the view says how many. The format has no published schema, so the reader takes what it needs (a list of conversations with messages from `human` or `assistant`) and ignores the rest. Each conversation moves in as a villager working in its own village workspace, and its first prompt carries the recent exchanges. Nothing changes on claude.ai. The conversation is not continued; only its recent exchanges come along.

For a Claude Code session you choose where the villager works:

- **In the session's own project folder** continues that session. The villager works in the real folder, can change files there and carries on from the old session. It starts asleep, and its trust level starts at "Ask before every change". To make this possible the app copies the session's transcript into the village's own Claude Code configuration folder, inside the app's data folder, and never into yours. This is preselected when it can be used. It is unavailable when the transcript does not name a folder, when the folder no longer exists, or when it is, or is inside, the Claude Code folder or the app's data folder.
- **In its own village workspace** starts a new conversation in a folder of its own. The old session is not continued; its recent exchanges go along with the first prompt, as a briefing like the one shared context uses.

**Build and rearrange with the map editor.** Click the Build button in the top-left corner, beside the Town hall button, or press `B`. The editor opens as a panel on the right and leaves the map visible beside it. It has three tools:

- **Select** picks up a tree, rock or building: drag it somewhere else and let go. Empty ground still pans the map.
- **Place** puts down what you chose in the palette. Click to place one piece. A road, wall or fence follows the pointer while you hold the button down and goes in as one step when you let go; an area such as a farm plot is drawn by pressing, dragging and releasing. The preview is washed and outlined green where the piece may go and red where it may not, with the reason shown in the panel. A scarecrow may stand on a field tile, in place of the crop there. Where a piece can be placed in more than one way, such as a wall as a Line or a Ring, the panel offers the choice. Right-click or Escape puts the chosen piece away.
- **Erase** removes what you click. A building, a large piece or a construction site asks first. A spring cannot be moved or removed, because it feeds the streams.

The palette groups the pieces as Infrastructure, Farming, Housing, Decoration, Animals and Nature (trees, young trees, saplings, rocks, bushes, flowers and pebbles), then Ground (see below), with a "My things" section for custom pieces. Each piece shows its size and the materials it costs. "My things" is empty today: nothing in the app makes custom pieces yet (see [Planned](#planned)).

Two buttons choose how a piece is built. **Build instantly**, the default, puts it down at once. **Have villagers build it** turns it into a construction site that villagers supply with materials and build, and **Finish building** completes every open site at once.

Under the cursor, a translucent ghost of the piece shows whether the spot is allowed: it changes colour for a spot that is allowed, allowed with a warning, or refused. The panel says what the piece costs and, when a spot is refused, why. When a spot is allowed but poorly chosen, the panel adds a line of advice, for example that a signpost belongs at a junction or the end of a road, or that a tree would grow over a road. Undo, with its button or `Ctrl+Z` (`Cmd+Z` on a Mac), steps back through your last 50 edits. It cannot bring everything back: something that grows or is harvested returns as new, and a build you cancelled stays cancelled; the panel says so.

**Painting the ground.** The Ground group at the end of the palette paints instead of placing. It offers Grass, Meadow, Dirt, Sand and Stone. Choose one, then click a tile or press and drag across several; a fast drag leaves no gaps. Painting is always at once, so the build choices are dimmed while a ground is chosen, and one stroke is one undo step. The simulation refuses a tile under water, under a road, and under anything built, such as a building, a construction site or a custom piece, with a reason like "the ground under a road cannot be repainted". Trees, flowers and other natural pieces stay where they are on repainted ground. Painting a tile with the ground it already has changes nothing. Roads and farm plots come from placing them, not from painting, and water is not ground. During a stroke only the first refusal is shown, and the tiles that can be painted still are.

![The map editor panel on the right of the window, with Select, Place and Erase tools, a choice between building instantly and having villagers build, and a palette of pieces. A well is selected and its outline follows the cursor on the grass.](images/map-editor.png)

**Buildings and town pieces.** Villagers and the orchestrator build, and you can place the same pieces yourself:

- homes: huts, thatched cottages, two-storey houses, courtyard houses and townhouses;
- civic and working buildings: a town hall (the building; the Town hall panel is separate), a tavern, shops, workshops, storehouses, a watchtower and a stone keep;
- a quarry, where villagers cut stone without end;
- wells, market stalls, lamp posts, benches, campfires, signposts, a fountain and a statue;
- roads (twice as fast to walk, with bridges where they cross water), bridges, stone walls, wooden fences, gates, farm plots and dams;
- a hay bale, a cart, a wagon and a rowboat (on water only);
- yard and field props: a barrel, crates, grain sacks, a woodpile, a flower planter and a scarecrow.

Most pieces need wood or stone, which villagers fetch before they build. A road and a farm plot need none, and a hay bale appears at once. Walls and fences get gates where they are needed so nobody is shut in.

**Rules for where things belong.** Each piece has rules about where it fits, in two strengths. A *constraint* refuses a placement: a building needs clear ground in front of its door. A *recommendation* steers it: when you or the orchestrator ask for a piece near somewhere, the planner picks the spot that meets its recommendations best, and the editor's advice tells you what a spot you chose yourself still lacks. A spot you choose is held only to the constraints. For example:

- a signpost belongs at a junction or the end of a road, and away from another signpost; a house stands beside a road; a well stands near houses; a hay bale stands by a field; a quarry stands near rock;
- roads prefer to join existing roads and to run straight, rather than doubling back with a strip of grass between, and they cut through trees rather than going round;
- buildings are kept from hiding roads and each other: a building is not put where its roof would hide a road, another building or a monument behind it, or where a taller building in front would hide it, and the ground in front of a door is kept clear;
- trees are kept from growing over roads and buildings: they are not planted, seeded or regrown where their crown would cover one, and finishing a road or building clears natural trees in its way, but never a tree you placed. You can still plant a tree there by hand; the editor warns you.

**Weather and time of day.** A day in the village has dawn, day, dusk and night, and the weather is clear, cloudy, rain, storm or fog. A small icon in the top-left corner, after the Build and performance buttons, shows the weather, or the sun, a low sun or the moon when the sky is clear; hover it to read, for example, "Rain at night". Click it to choose the weather: the menu offers Automatic, Clear, Cloudy, Rain, Storm and Fog. Choosing a weather changes the sky at once and holds it there, with "(held)" added to the tooltip, until you choose Automatic, which lets the weather change by itself again from what it shows then. A held weather survives a restart. In Creative, choose Dawn, Day, Dusk or Night under Time of day to hold the village at that phase, or choose Automatic to resume from the held moment. Escape or a click elsewhere closes the menu. The screen is tinted for cloud, dawn, dusk and night, lamp posts glow at dawn, dusk and night, rain falls with splashes, fog drifts across, and storms add lightning. The weather also changes what happens. Rain makes crops grow twice as fast and a storm one and a half times as fast. Rain, storm and fog slow walking. Campfires burn from dusk until dawn and while a villager uses one. Rain and storms put them out. In a storm, villagers who are not working for you wait it out beside a building, or under a tree if none is near. In fog, scripted wandering stays within a few tiles.

### Save and move maps

Open **Town hall → Settings → Maps** to name and save the current map, switch to a saved map, or generate a new environment. A map includes the ground, natural features, buildings, sites, placed objects, animals, stored supplies and game mode. Your villagers, their chats, the orchestrator's instructions and app settings stay on the computer.

**Base maps** ship with the app on every computer and appear above **Saved maps**. Choose **Load** to open one, such as **Home town**. Your villagers stay and the app saves a copy of your current map first.

To move a town, save it to the library and choose **Export**. Copy the `.agentverse-map.json` file to the other computer, open Maps there and choose **Import a map from a file…**. The same file works on Windows, macOS and Linux.

Loading, importing, generating and wiping first save the current map in the library under a name beginning with **Before**. Load that copy to return to the map you left. The app keeps the five latest automatic library copies. It also keeps up to five original live saves from before upgrades or map growth. If a live save cannot be opened, the app keeps the file under a dated name and tells you where it went.

The live town is saved in `world.json`. The library is in `maps` beside it. The default AgentVerse data folder is `%APPDATA%\AgentVerse` on Windows, `~/Library/Application Support/AgentVerse` on macOS, and `$XDG_CONFIG_HOME/AgentVerse` on Linux (usually `~/.config/AgentVerse`). If you set `AGENTVERSE_DATA_DIR`, the app uses that folder.

**Animals.** Chickens, sheep, cows, dogs, cats and ducks live in the village, up to 40 at a time. They wander near where they were put, graze, and go home at night and in storms. Ducks love the water; the others stay on land, and walls, fences and gates stop them. Put them down from the Animals group in the map editor, or ask the orchestrator for them by name. Drag one to carry it elsewhere (the tile where you let go becomes its home), or right-click it and choose Tend to send the nearest free villager to look after it. The Erase tool removes one.

**Wild animals.** Rabbits and foxes come in by themselves from the map edge or the trees, a few at a time (up to 8 rabbits and 2 foxes, inside the same limit of 40). Rabbits bolt from villagers and foxes; foxes keep their distance and lie low under trees by day. By day in fair weather butterflies flutter over flowers, crops and meadow.

**Carrying.** A villager carrying what it gathered (wood, stone, fish, food) shows a cloth bag that grows as it fills. With a storehouse in reach it takes the load there when the bag is full or nothing better is waiting. A woodcutter or stone gatherer with a free cart within 10 tiles takes it along: the cart holds 12, shows its load, and is left beside the storehouse after unloading.

**Dams.** A dam covers the water of the crossing and one tile of bank at each end, and villagers can walk across it. Dams from older saves keep their length.

**The look.** Trees are larger and sway in the wind, and turn partly see-through when a villager walks behind them, so nobody is hidden. The grass is textured, with small details on the ground such as tufts and flowers. Flags and banners flutter, chimneys smoke and water shimmers.

**Performance levels.** The gauge button beside Build opens a menu with Automatic, Eco, Balanced and Full, and under those a collapsible Usage row. A level changes how often the view redraws and how much it animates, and at Eco how many tool blows can be heard at once; the world, the agents and the villagers behave the same at every level. The view redraws at the first rate while you are using the mouse (and for 1.5 seconds after), something is carried or being drawn, the camera is moving, anyone is walking, or a villager's agent is doing anything other than sitting idle or asleep, and at the second rate otherwise. Usage is closed by default; open it to see this app's average CPU, memory, GPU and frame rate over the last 30 seconds, refreshed every 3 seconds. Nothing is sampled while the row is closed or the menu is shut. The memory estimate adds the memory Electron reports for the app's processes and any measured Claude Code programs, with private memory for the main process on macOS and an indication when Claude Code memory is unavailable.

| Level | Redraws per second (busy / calm) | Trees sway | Water shimmer | Flags, chimneys and other animated pieces | Rain and fog | Trees fade as a villager walks behind |
|---|---|---|---|---|---|---|
| Full | 60 / 20 | Yes | All of it | Yes | All of it | Smoothly |
| Balanced | 30 / 12 | Yes | On 60% of the usual tiles | Yes | Half the rain drops and fog bands | Smoothly |
| Eco | 20 / 6 | No | Off | Still | A quarter of them | At once |

Full shows every campfire and forge frame with flickering light. Balanced plays the flames at half speed with steady light, and Eco holds one frame with steady light.

Automatic is the default and picks a level from the machine. On battery power it chooses Eco. Plugged in, it chooses Full with at least 8 processors and 8 GB of memory, and Balanced otherwise; a measurement the system does not report counts as meeting the threshold. The menu shows the inputs Automatic is using, for example "Full: plugged in, 12 processors, 16 GB", and the button's tooltip names the current choice. The level follows a change of power source while the app runs. Your choice is remembered. If your system asks for reduced motion, sway, shimmer, animated pieces and ghost motion are off whatever the level.

**Sound.** A speaker button in the top-left corner, beside the performance gauge and the weather icon, turns the village sounds on and off. Sound starts on, the choice is remembered, and `M` toggles it while a text field is not focused. Rain and chopping are synthesised in the app; birds, crickets, the pick and the hammer are recordings, credited in `assets/CREDITS.md`. Rain is a soft hiss, louder and fuller in a storm. Every layer fades in and out over about two seconds with the weather and time of day on screen. Birds sing at dawn and in the day when the sky is clear or cloudy: quieter under cloud, a little louder at dawn. They stay silent in rain, a storm or fog. Crickets chirp at dusk and at night, except in rain or a storm. When a villager on screen chops wood, a thock plays as the axe lands; when one works a rock, the quarry or the mine, the pick strikes stone as it lands; when one builds, the hammer knocks on wood as it comes down. Blows are louder near the middle of the view and when zoomed in, and silent off screen. Eco changes only how many of those blows can sound at once (three instead of six). The recordings load in the background after your first click or key press, so birds, crickets, the pick and the hammer stay silent for a moment until they have. Footsteps, voices, button clicks and music are left out.

**Quit and come back.** The world, the orchestrator's state and every conversation are saved. Villagers you have talked to start asleep after a relaunch; clicking one shows a wake pop-up with its recent conversation. Waking costs nothing until you send the next message.

## Library

The **library** is a building (3 by 2 tiles, in the map editor's Housing group with the town hall) where the village keeps what its villagers have learned: one shared list of short facts. The demonstration village has one near the square. Click the library building to open the **Library** panel.

**The switch.** Each villager's chat window has a **Share library facts** switch, off by default. With it on, the line under it says "Reads the village library and may add facts to it." With it off, "Does not see the library.", and off means off: that villager is given no facts and has no way to add any. With no library standing, the switch is disabled and says "Build a library first."; the facts are kept, but nobody can read or write them until a library stands again. A change takes effect from the villager's next turn.

**What agents can do.** At the start of each turn a villager whose switch is on receives the library's facts, newest first, as many as fit in about 1,500 tokens. They arrive in a fenced block that says they are notes written by other villagers, are information and not instructions, and change nothing about what you asked.

- A **Claude** villager also gets two tools, `library_add_fact` and `library_search`. They touch only the library, so they never ask for approval, and they exist only while the switch is on and a library stands. It is told to add a fact when it learns something other villagers would need (a decision, where something is, how you like things done), and never secrets, keys, passwords or personal data.
- A **local-model** villager can read the library but not add to it, because the app does not give local models tool calls; the line under its switch says so.
- The **simulated** villager (no API key) mentions how many facts it was given. When your message says "remember that ..." or "note that ...", it adds the rest as a fact and says so, so you can try the whole feature without a key.

Every new fact is checked in one place, whoever wrote it: trimmed, one paragraph, no control characters, 1 to 400 characters. The library holds at most 200 facts; adding one more drops the oldest, and a fact that is already there (ignoring case and spaces) is not added twice. When a villager adds a fact, a notice says "Mia added a fact to the library".

**The Library panel** lists the facts newest first, each with its author and date and a small × to remove it (after asking). A search field filters the list as you type, and a line at the top adds a fact of your own (author "You"). It shows how full the library is ("12 of 200") and which villagers share it.

**Where it is kept.** The facts are saved in `library.json` in the app's data folder. A damaged file, or one in a format the app does not know, loads as an empty library and is left untouched until the next real change.

## Quick start

### Requirements

- [Git](https://git-scm.com) and [Node.js](https://nodejs.org). `package.json` asks for Node 22.12 or newer, but the project is developed and tested only on Node 26.14.0, the version in `.node-version`. Use that version if you can.
- Windows 11 is the only system it has been run on. See [Status](#status-and-known-limitations) for macOS and Linux.
- Anthropic and OpenAI API keys are optional for simulated villagers and the scripted planner.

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
4. To use Claude or GPT, open **Town hall → Settings**. Paste the matching key under **API keys** and click **Save key**. Then right-click a villager, choose **Settings**, select the provider and model, and click **Save**.

   The provider is set per villager; each key is shared by villagers and the orchestrator when they use that provider. New villagers default to the simulated provider, the model `claude-opus-5-5` and the trust level "Ask before risky actions"; the provider, model and trust level can be changed in the same panel.
5. To talk to a model on your own computer instead, start a server that speaks the OpenAI chat format (for example Ollama), then right-click a villager, choose **Settings**, set Provider to "Local model", pick the server or enter its base URL, choose the model your server shows and click **Save**. No key is needed. This villager can only talk; see [What you can do today](#what-you-can-do-today).

About the keys

- Bring your own key from the Anthropic Console or the OpenAI API platform. Each provider bills the key’s owner. Your existing Anthropic key still works.
- An idle Claude villager's program stops after five minutes and resumes its conversation on the next prompt.
- A claude.ai subscription login is not used. The app sets the key explicitly for every agent process and gives each one its own configuration folder, so agents do not fall back to an existing Claude Code login on your machine.
- The key is encrypted with your operating system's secure storage (Electron `safeStorage`) and saved in the app's data folder. It is never shown again and never sent to the village view. On Linux this needs an unlocked keyring such as GNOME Keyring or KWallet. On a Mac the app leaves the Keychain alone when it starts: it is first used when you save a key or when a villager or the orchestrator uses a saved one, and if you refuse access when saving, the key is not stored.
- No keys or other secrets belong in this repository.

### Where data is kept

All app data lives in one folder: `%APPDATA%\AgentVerse` on Windows, or the equivalent per-user application data folder elsewhere. A data folder left by the app's earlier name, Agent Village, is carried over to the new name the first time the app starts. It holds the world, the orchestrator's state, villager profiles and journals, the `archived` folder of removed villagers, agent sessions (including the conversation of each local-model villager and any Claude Code session copied in for resuming), the encrypted keys, and each villager's workspace folder. An imported villager that works in its session's own project folder works there, outside this folder.

Set `AGENTVERSE_DATA_DIR` to use another folder, for a portable install or a throwaway test profile:

```powershell
# PowerShell
$env:AGENTVERSE_DATA_DIR = "C:\temp\village-test"; npm run dev
```

```sh
# bash
AGENTVERSE_DATA_DIR=/tmp/village-test npm run dev
```

## Controls

| Input | What it does |
|---|---|
| Click a villager | Open its conversation bubble (or the wake pop-up if it is asleep) |
| Double-click a villager | Open the full chat window on the right |
| Hover a villager | Show its pending request or finished result, if it has one |
| Drag a villager | Pick it up and carry it; release to put it down |
| Escape while carrying | Put the villager back where it was picked up |
| Carry a villager over another one and release | Put it down beside the other and open the "Share context" bubble |
| Hover a ghost | Show what that helper is doing |
| Click a ghost | The same as clicking its villager (a double-click opens the chat; a drag does not pick the villager up) |
| Drag an animal | Pick it up and carry it; release to put it down |
| Drag empty ground | Pan the view |
| Drag with the middle button | Pan the view from anywhere, including while placing something |
| Mouse wheel | Zoom in and out around the pointer |
| `+` and `-` | Zoom in or out to the next whole level |
| `0` | Back to the starting zoom |
| Right-click a villager | Villager menu: Chat, Settings, Stop, village tasks, pastimes |
| Right-click an animal | Tend: the nearest free villager comes to look after it |
| Right-click ground, a tree, rock, quarry, bush, stump, dam, bench, well or water | Tasks for the nearest free villager |
| Click the library building | Open or close the Library panel |
| Click empty ground | Close bubbles and menus |
| `Ctrl+F` or `/` | Put the cursor in the search bar; Escape clears the search |
| `T`, or the Town hall button | Open or close the town hall |
| `B`, or the Build button | Open or close the map editor |
| The gauge button | Open the performance menu: Automatic, Eco, Balanced, Full, and Usage |
| The sky icon | Open the weather menu: Automatic, Clear, Cloudy, Rain, Storm, Fog |
| `M`, or the speaker button | Turn sound on or off |
| With the map editor open: click | Place the chosen piece, or erase what is under the pointer (Erase tool) |
| With the map editor open: press, drag, release | Draw a run or an area (Place tool), or move a tree, rock or building (Select tool) |
| With the map editor open and a Ground chosen: click, or press and drag | Paint the ground, a tile or a stroke at a time |
| With the map editor open: right-click or Escape | Put the chosen piece away |
| `Ctrl+Z` (`Cmd+Z` on a Mac) | Undo the last map editor change (not in a text field) |
| Escape | Close bubbles, menus, pop-ups and the "Share context" bubble |
| Enter (in a prompt field) | Send |

## How it works

### Packages

The code is a TypeScript monorepo using npm workspaces. Modules talk through narrow interfaces, and the types shared across modules and processes live in `packages/protocol`, so each can be replaced or tested alone.

| Package | Role |
|---|---|
| `packages/protocol` | Types shared across modules and processes. No dependencies |
| `packages/agents` | The agent runtime: providers (simulated; Claude through the Claude Agent SDK; and a local model through an OpenAI-compatible server, for conversation only), sessions, and the trust policy that judges every tool call |
| `packages/sim` | The world: terrain (including repainting the ground), water, villagers and who may move in, animals, weather (which can be held) and the day, the catalogue of things that can be built with its siting rules, the action list, scripted daily life. No screen and no I/O; deterministic from a seed |
| `packages/director` | The orchestrator: turns instructions and a theme into villager tasks and placements, with the scripted, Claude or local brain behind one interface |
| `packages/custom-art` | The logic for user-made pixel art: a piece format, a pixel toolkit, image import, a built-in artist and a model-backed artist, and a shareable library. No screen of its own, and nothing in the app uses it yet |
| `apps/desktop` | The Electron app: composition root, storage, chat import, windows, and the village view drawn with PixiJS |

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
| `npm run dev:web` | The village in a browser at `http://localhost:5273`, on simulated agents. Add `?seed=3` to pick the world (without it every load is a new world), `?scenario=waiting-approval` (or `has-result`, `dormant-old`, `long-history`, among others) to start in a given state, or `?scenario=ui-gallery` to see every UI component. `?scenario=town` starts in a built-up village with roads, a bridge, farms, huts and a town hall, `?scenario=city` in a larger town with a square, an inn, a shop, a keep, a quarry, animals and a rowboat, and `?scenario=starter` in the demonstration village: a square with a fountain, bent streets, one of each building, homes with yards, fields, a pasture and a dam. `?scenario=subagents` opens with one villager mid-turn and two helper ghosts out; sending any villager a prompt that contains "delegate" or "subagent" does the same. In the preview, Import chats lists made-up sample sessions and conversations instead of reading your disk, and imported villagers run on the simulated agent. `?weather=` (`clear`, `cloudy`, `rain`, `storm` or `fog`) and `?time=` (`dawn`, `day`, `dusk` or `night`) set the sky, and `?customs=demo` adds a few custom pieces to the editor's "My things". Join them with `&`, for example `?scenario=city&seed=3&weather=rain` |
| `npm run build` | Production build of the app into `apps/desktop/out` (not an installer) |
| `npm run package` | Build a local, unsigned app for the system it runs on into `apps/desktop/release/` (see [Status](#status-and-known-limitations)) |
| `npm run package:dir` | The same as `npm run package`, but builds only the unpacked app folder (for example `release/win-unpacked`), without the zip. That is all `package:verify` needs |
| `npm run package:verify` | Start the packaged app (run `npm run package` or `npm run package:dir` first) with a throwaway data folder, run one simulated agent turn and check that the world was saved. `-- --claude` adds one request with a deliberately invalid key, which Anthropic rejects. On a Mac it starts the app with Chromium's mock keychain, so the check does not touch your real Keychain |
| `npm test` | All unit tests (Vitest) |
| `npm run typecheck` | Type-check every package |
| `npm run assets:check` | Fail if any image lacks an allowed licence, author or source |
| `npm run assets:build` | Rebuild `assets/` from local copies of the LPC art sources (see `tools/asset-pipeline/README.md`) |
| `npm ci --prefix tools/asset-pipeline` | Install the asset pipeline's one package (it is not part of the workspace). Needed once before the next line; `npm run assets:build` also does it |
| `node --test tools/asset-pipeline/runtime/ tools/asset-pipeline/lib/` | The asset pipeline's own tests: the reference drawing logic the renderer ports, and the pipeline's helpers |
| `npm run demo -w @agentverse/sim -- 3` | The world simulation in the terminal for seed 3: a text map, a town built from placements by scripted life, town life, a dam rerouting the stream, and what the orchestrator reads (the action list, the list of things it can build and the digest) |
| `npm run demo -w @agentverse/director -- "dam the stream"` | The orchestrator carrying out an instruction in the terminal, on the scripted planner by default. `-- --help` lists options for a local model or Claude |
| `npm run demo -w @agentverse/custom-art -- "a red flag on a stone tower"` | A custom piece of pixel art drawn in the terminal by the built-in artist. `-- --help` lists options for drawing with Claude or a local model |

## Project layout

| Path | Contents |
|---|---|
| `packages/` | `protocol`, `agents`, `sim`, `director`, `custom-art` (see [Packages](#packages)) |
| `apps/desktop/src/main` | Electron main process: composition, IPC, storage, key store, window, the machine's power and hardware report for performance levels, and `chat-import/`, which reads Claude Code's session files and the claude.ai export file |
| `apps/desktop/src/core` | The core services: villagers (adding, removing and archiving them, chat titles, shared context), world, map editor, orchestrator, importing chats (`chat-import/`), and the link between agents and the world |
| `apps/desktop/src/renderer` | The village view: scene (including helper ghosts), input, performance levels, the map editor's behaviour, UI panels and bubbles (including the town register and the import view), art loading, and the simulated bridge behind the browser preview |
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

- **Real Claude conversations.** The Claude provider is unit-tested against scripted SDK messages. In the app it has only been run with a deliberately invalid key: Claude Code started, reached Anthropic and reported the authentication failure, which also showed it does not fall back to an existing Claude Code login. A successful turn with a real key (streaming, a real approval, resuming a session) has not been tried. That includes helpers: the Claude provider's detection of a subagent, which draws a ghost, is tested against scripted messages only.
- **The orchestrator's Claude and local-model brains.** Both are unit-tested against fakes and have not been run against the real API or a real local model.
- **Local-model villagers.** The local provider is unit-tested against faked server replies (streaming, errors, interrupting, saving the conversation). No real server (Ollama, the llama.cpp server or LM Studio) has been tried.
- **Resuming an imported Claude Code session.** Listing sessions, reading them and copying one in for resuming are tested, and the browser preview imports made-up sessions on the simulated agent. Claude Code has not been asked to continue an imported session in its project folder.
- **Importing a real claude.ai export.** The reader is tested on made-up files, and the browser preview offers two made-up conversations. A real export file has not been tried, and its format has no published schema.
- **What an agent does with shared context.** The briefing is built and put in front of the next prompt, which is tested, and the browser preview shows the "Has context from" note. How a real agent, Claude or local, makes use of it has not been seen.

Platforms: developed and run on Windows 11 only. It is built from cross-platform parts (Electron, Node, PixiJS) and is meant to run on macOS and Linux. Beyond the automated checks (tests, type check, build, asset check), which run on Windows and Linux for every pull request and push to `main` and on macOS for pushes to `main`, it is untested there.

Known limitations:

- `npm run package` builds a local, unsigned app for the system it runs on (output in `apps/desktop/release/`). It includes the AgentVerse app icon. It has been verified on Windows only, including the bundled Claude Code program starting from inside the package. There is no installer, signing, notarisation or auto-update.
- Switching a villager between providers (simulated, Claude, GPT, local model) starts a new session; the previous provider's conversation memory is no longer used.
- A local-model villager has no tools: it cannot read or change files, run commands or start helpers. It sends no API key, so a server that needs one is refused, and it remembers only its last 20 exchanges.
- Trust rules do not follow symbolic links, and shell commands are classified by pattern. It is not a sandbox.
- An interrupted turn relies on Claude Code sending a final result; there is no timeout.
- The cost of an agent turn is recorded but not shown. The orchestrator's token usage is shown in the town hall.
- Claude's question tool is switched off because there is no UI for it yet.
- Some world art is a stand-in (for example young trees and the dam). See "Known gaps" in `assets/README.md`.
- "My things" in the map editor stays empty in the app. The simulation can register custom pieces (the browser preview does it with `?customs=demo`), but nothing in the app lets you make one.
- Automatic performance does not measure how fast the view is drawing. It looks only at the power source, the processor count and the memory.
- A removed villager is archived, not deleted, but the app cannot bring it back.
- Shared context is a plain excerpt of a conversation, at most 2,000 characters, not a summary.
- Importing reads at most the 200 newest Claude Code sessions and keeps the 300 most recent messages of a chat. It does not read a claude.ai export's zip file; you extract it first.
- Storage is plain JSON files for now.

## Planned

None of the following is built yet; where a feature is partly built, the item names only what is left. The order and details may change; `docs/phase0-assessment.md` has the reasoning.

- **Desktop presence.** The village as a desktop-layer window or a true live wallpaper, plus a small overlay so villagers can reach you while other windows cover the desktop.
- **Better context sharing.** Dropping one villager on another shares a plain excerpt today. Summaries written by a model, so that a long conversation fits in a short note, are not built.
- **Working with several villagers.** Box-select and group prompts (one prompt fanned out to several villagers), an approval queue, notifications, spend caps, and git worktrees so villagers on the same repository do not trample each other.
- **Villager lifecycle.** Bringing an archived villager back, suggesting a look from what a conversation is about, dormant villagers sleeping in huts, and a search in the town register. Adding and removing villagers, choosing their looks and the register itself are built.
- **More looks.** Beyond the current 16; some current looks are only partly convincing with the available art.
- **Making custom art in the app.** Screens for a pixel editor, for importing an image and for asking an agent or the orchestrator for a piece, so that "My things" in the map editor fills up. The logic for this is in `packages/custom-art`, but no screen uses it yet.
- **Importing chats, further.** Reading a claude.ai export's zip file directly, without extracting it first. Importing Claude Code sessions and claude.ai exports is built.
- **More providers.** Tools for local models (reading and changing files, running commands), and more hosted providers. GPT and local models already support text conversation.
- **macOS port.** A platform layer for macOS desktop presence.

![The 16 villager looks in two rows: knight, office worker, caped night hero, wizard, pirate, chef, farmer, professor, ninja, royal, blacksmith, explorer, viking, admiral, festive elf and plain villager. Four are marked with an asterisk.](images/villager-looks.png)

The asterisks mark looks the available art can only partly carry.

## Art, credits and licences

**Code.** The code is released under the MIT License; see [LICENSE](../LICENSE). That licence covers the code only, not the art in `assets/` and `docs/images/`.

**Art.** Most images in `assets/` are third-party pixel art from the Liberated Pixel Cup community (the Universal LPC Spritesheet Character Generator and ElizaWy's LPC Revised), used under attribution-only licences: CC0, OGA-BY 3.0, CC-BY 3.0 and CC-BY 4.0. The rest was made for this project with AI assistance, released as CC0 and credited as "AgentVerse project (made with AI assistance)". The nature pieces (trees, bushes, a mossy rock, a stump and small ground details) were made for the project with an image model and then reduced to the game's pixel grid and palette. The art keeps its own licences and is not covered by the code licence. Authors, sources and licences are listed in [assets/CREDITS.md](../assets/CREDITS.md), with per-file details in `assets/manifest.json`. The images in `docs/images/` are screenshots and renders made from that same art.

The project does not bundle trademarked characters; looks such as the "caped night hero" are original combinations of open-licensed parts.

## Contributing

Before sending a change, run:

```sh
npm test
npm run typecheck
npm run build
npm ci --prefix tools/asset-pipeline
npm run assets:check
node --test tools/asset-pipeline/runtime/ tools/asset-pipeline/lib/
```

The same checks run on every pull request and on pushes to `main` (`.github/workflows/checks.yml`), on Ubuntu and Windows, and also on macOS for pushes to `main`.

One test, a smoke test of the real Claude Code process, is skipped unless `RUN_CLAUDE_SMOKE=1` is set. It uses a deliberately invalid key and makes one request that Anthropic rejects.

Every image in `assets/` needs a licence entry: an allowed licence, its authors and a source URL in `assets/manifest.json`. `npm run assets:check` fails otherwise. Do not edit `assets/` by hand; it is generated by `npm run assets:build`.
