<img src="assets/app-icon/icon.png" width="96" alt="AgentVerse icon">

# AgentVerse

Your AI agents live as villagers in a pixel village.

<p align="center">
<img src="docs/images/hero.gif" alt="The demonstration village in daylight: a square with a fountain, water, and villagers walking, as the view pans across the town." width="640">
</p>

AgentVerse is a top-down pixel-art village where each of your AI agents is a villager. You look down on the village, talk to villagers, and lay out the town. Real agents are Claude, through the Claude Agent SDK; with no key set, a simulated agent replies; and the app runs on your computer.

## Highlights

<table>
<tr>
<td width="33%" valign="top">
<img src="docs/images/chat.gif" alt="A chat panel on the right: a prompt is typed, and the villager replies in the thread." width="250"><br>
<strong>Talk to your villagers</strong><br>
Open a villager's chat, type a prompt, and read the reply.
</td>
<td width="33%" valign="top">
<img src="docs/images/search.gif" alt="Search for the word release, showing two matching villagers, then the opened chat at the matching message." width="250"><br>
<strong>Find anyone by chat</strong><br>
Type in the bar to match a name or a message, then open that villager's chat.
</td>
<td width="33%" valign="top">
<img src="docs/images/helpers.gif" alt="A villager mid-turn, with two helper ghosts floating around it." width="250"><br>
<strong>See helpers as ghosts</strong><br>
A helper the agent starts appears as a ghost floating around its villager.
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/images/map-editor.png" alt="The map editor panel, with a well selected and its outline following the cursor on the grass." width="250"><br>
<strong>Build the village yourself</strong><br>
Open the map editor, choose a piece, and place it on the map.
</td>
<td width="33%" valign="top">
<img src="docs/images/village-day.png" alt="The demonstration village in daylight." width="118"> <img src="docs/images/village-dusk.png" alt="The demonstration village at dusk." width="118"><br>
<img src="docs/images/village-night.png" alt="The demonstration village at night." width="118"> <img src="docs/images/village-rain.png" alt="The demonstration village in the rain." width="118"><br>
<strong>Day, night and weather</strong><br>
A day runs through dawn, day, dusk, and night, and the weather is clear, cloudy, rain, storm, or fog.
</td>
<td width="33%" valign="top">
<img src="docs/images/town-hall-panel.png" alt="The town hall panel, with the orchestrator playing and a plan for villagers to chop wood and plant saplings." width="250"><br>
<strong>Direct the town hall</strong><br>
Give the orchestrator an instruction and it turns that into villager tasks.
</td>
</tr>
</table>

## Quick start

You need Git and Node.js 26.14.0, the version in `.node-version`. `package.json` allows Node 22.12 or newer. It runs on Windows 11 and macOS (Apple silicon). Linux is meant to work and has not been tried. An Anthropic API key is optional.

```sh
git clone https://github.com/standon99/AgentVerse.git
cd AgentVerse
npm ci
npm run dev
```

For a look with no key, run `npm run dev:web` and open http://localhost:5273/?scenario=starter.

In a villager's Settings, paste your Anthropic API key under "Anthropic API key" and click Save key. It is encrypted with your operating system's secure storage (Electron `safeStorage`) and saved in the app's data folder.

## Build the desktop app

A production build, not an installer, lands in `apps/desktop/out`.

```sh
npm run build
```

A local, unsigned app for this system lands in `apps/desktop/release/`.

```sh
npm run package
```

## Controls

| Input | What it does |
|---|---|
| Click a villager | Open its conversation bubble |
| Double-click a villager | Open the full chat window on the right |
| Drag a villager | Pick it up and carry it; release to put it down |
| Right-click a villager | Open its menu: Chat, Settings, Stop, tasks, pastimes |
| Mouse wheel | Zoom in and out around the pointer |
| `T` | Open or close the town hall |
| `B` | Open or close the map editor |
| `Ctrl+F` (`Cmd+F` on a Mac) | Put the cursor in the search bar |
| `M` | Turn the sound on or off |

## Learn more

- [Guide](docs/guide.md): everything the app does
- [Art and credits](assets/README.md): the pictures, and who made them

## Status

- Early. The app is a standalone window with a generated world, eight villagers, the orchestrator, and a map editor. A new world starts wild.
- Not built yet: a live wallpaper, a screen for making your own art, and a way to bring an archived villager back.
- Real Claude conversations, local-model villagers, and the orchestrator's Claude and local brains are implemented and have not been run for real. It has been run on Windows 11 and macOS only. The packaged app is unsigned, with no installer or auto-update.

## Licence and credits

The code is released under the MIT License. See [LICENSE](LICENSE).
The art keeps its own licences. Authors and sources are in [assets/CREDITS.md](assets/CREDITS.md).
