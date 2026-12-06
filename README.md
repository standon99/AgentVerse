# Agent Village (working title)

AI agents as villagers in a live pixel-art village on your desktop.

**Status: milestone 0.** One villager in a plain window, with placeholder art. You can prompt it, watch its status, approve or deny what it asks to do, quit, and wake it again later with its memory intact.

## Run it

You need [Node.js](https://nodejs.org) 22.12 or newer (the version this repo is developed on is in `.node-version`) and Git.

```
npm install
npm run dev
```

`npm install` also downloads Electron's runtime (about 100 MB) the first time.

The villager starts on a **simulated agent**, which needs no account and costs nothing. To use a real one, right-click the villager, open Settings, choose Claude and paste an Anthropic API key. The key is stored encrypted by your operating system and usage is billed to the key's owner.

Other commands:

| Command | What it does |
|---|---|
| `npm run dev:web` | The village view alone in a browser at `http://localhost:5273`, on a simulated agent. Add `?scenario=dormant-old` (or `waiting-approval`, `has-result`, `claude-no-key`) to start in a given state |
| `npm test` | All unit tests |
| `npm run typecheck` | Type-check every package |
| `npm run build` | Production build of the app |

Set `AGENT_VILLAGE_DATA_DIR` to keep all app data in a folder of your choice, for a portable install or a throwaway test profile.

## Layout

| Path | Owns |
|---|---|
| `packages/protocol` | Types shared across modules and processes. No dependencies |
| `packages/agents` | Agent runtime: providers (simulated, Claude), sessions, the trust policy that judges every tool call |
| `apps/desktop` | Electron app: composition root, storage, windows, and the village view (PixiJS) |
| `docs/phase0-assessment.md` | Feasibility, stack, architecture, milestones and decisions |

Modules talk only through the interfaces in `packages/protocol`, so each can be replaced or tested alone.
