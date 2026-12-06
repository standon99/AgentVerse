# Agent Village (working title)

AI agents as villagers in a live pixel-art village on your desktop.

**Status: early, standalone window.** A generated world of forests, rocks and streams with eight townsfolk living in it.

- Click a villager to talk to it; on the first prompt it becomes an agent with its own saved conversation. Double-click for the full chat window. It walks to your cursor when it needs approval or has a result.
- Right-click a villager, tree, rock or water to give work in the world: chop, plant, gather stone, fish, build a dam. Dams reroute the stream.
- Press **T** for the town hall: give the orchestrator an instruction ("dam the stream and replant the forest"), set a theme, play or pause it, and choose its brain (a free built-in planner, Claude, or a local model).
- Quit and relaunch: the world, the orchestrator and every conversation are restored.

## Run it

You need [Node.js](https://nodejs.org) 22.12 or newer (the version this repo is developed on is in `.node-version`) and Git.

```
npm install
npm run dev
```

`npm install` also downloads Electron's runtime (about 100 MB) the first time.

Villagers start on a **simulated agent** and the orchestrator on a built-in planner; neither needs an account or costs anything. To use real ones, right-click a villager, open Settings, choose Claude and paste an Anthropic API key. The key is stored encrypted by your operating system and usage is billed to the key's owner.

Other commands:

| Command | What it does |
|---|---|
| `npm run dev:web` | The whole village in a browser at `http://localhost:5273`, on simulated agents. Add `?seed=3` to pick the world, `?scenario=waiting-approval` (or `has-result`, `dormant-old`, `long-history`) to start in a given state, or `?scenario=ui-gallery` to see every UI component |
| `npm run demo -w @agent-village/sim -- 3` | The world simulation as a text map in the terminal, including a dam rerouting a stream |
| `npm run demo -w @agent-village/director -- "dam the stream"` | The orchestrator carrying out an instruction, in the terminal |
| `npm test` | All unit tests |
| `npm run typecheck` | Type-check every package |
| `npm run build` | Production build of the app |
| `npm run assets:check` | Fails if any image lacks an allowed licence, author or source |

Set `AGENT_VILLAGE_DATA_DIR` to keep all app data in a folder of your choice, for a portable install or a throwaway test profile.

## Layout

| Path | Owns |
|---|---|
| `packages/protocol` | Types shared across modules and processes. No dependencies |
| `packages/agents` | Agent runtime: providers (simulated, Claude), sessions, the trust policy that judges every tool call |
| `packages/sim` | The world: terrain, water, villagers, the action list, scripted daily life. No screen, deterministic from a seed |
| `packages/director` | The orchestrator: turns instructions and a theme into villager tasks; cloud, local or built-in planner |
| `apps/desktop` | Electron app: composition root, storage, windows, and the village view (PixiJS) |
| `assets` | The art, its manifest and `CREDITS.md`. Art is by the Liberated Pixel Cup community under attribution licences |
| `tools` | Scripts that build and check the asset set |
| `docs/phase0-assessment.md` | Feasibility, stack, architecture, milestones and decisions |

Modules talk only through the interfaces in `packages/protocol`, so each can be replaced or tested alone.
