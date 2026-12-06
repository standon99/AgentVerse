# Milestone 0: one real villager

Date: 2026-12-05. Machine: Windows 11 build 26200, i5-12400F, RTX 3070, 32 GB RAM, Node 26.14.0, Electron 45.6.1.

## What exists

A standalone window with one placeholder villager backed by an agent. You can prompt it from a bubble, watch a one-line status, approve or deny a request after it walks over to the cursor, read the full journal, and quit and relaunch to find it asleep with its memory kept. The backing agent is switchable between a simulated one and Claude.

## What was checked, and how

| Check | Method | Result |
|---|---|---|
| Unit tests | `npm test` | 436 pass. Covers the trust policy at all three trust levels, the runtime, both providers, the view's state reducer, the villager's movement logic, camera and commands |
| View behaviour | Browser preview driven by hand: wake pop-up, prompt bubble, status line, approval bubble, result bubble, context menu | Works |
| Real app, full turn | Electron app driven over its debugging port: prompt, risky request, allow, result | Works. The view has no access to Node, as intended |
| Quit and resume | Clean quit, relaunch on the same data folder | Villager starts asleep with its session id; after waking, the next reply recalled the earlier prompt |
| Claude provider with no key | Selected Claude with nothing stored | Refused with a plain message; no process was started |
| Claude provider inside Electron | A deliberately invalid placeholder key | Claude Code started, reached Anthropic, and the auth failure appeared in the journal in about 1.5 s |
| Isolation from the user's own Claude Code login | Same test, run on a machine that is signed in to Claude Code | The turn failed instead of succeeding on the existing login, so isolation holds |
| Key storage | Stored and removed the placeholder key through the app | Encrypted by the operating system; never returned to the view |

## Numbers

- An idle Claude Code process after one failed turn: about 187 MB working set, 356 MB private memory. Expect more during real work.
- Time from prompt to failed turn with an invalid key: about 1.1 s in the runtime alone, 1.5 s through the app.

## Not checked yet

- A successful turn with a real key: streaming text, thinking summaries, a real permission request and resuming a real session. These paths are covered only by tests that feed scripted SDK messages.
- CPU, GPU and memory of the app itself against the performance budget.
- Whether session retention (`cleanupPeriodDays` set to 100 years) is honoured by Claude Code's cleanup.
- A packaged build. The Claude Code binary will need to sit outside the app archive.
- macOS and Linux.

## Known rough edges

- The world is a small fixed rectangle and does not fill a large window.
- Switching a villager between the simulated and Claude providers replaces its session id, so the previous provider's memory is no longer reachable. Session ids should be kept per provider.
- Path rules do not follow symbolic links, and shell commands are classified by pattern. Anything unrecognised counts as risky, but this is rule-based confinement, not a sandbox.
- A turn that is interrupted relies on Claude Code sending a final result; there is no timeout.
- Each status line is written to the journal, which will be noisy with a real agent.
- The cost of a turn is recorded but not shown anywhere.
- The Claude question tool is switched off because the village has no question UI yet.
