#!/usr/bin/env node
// Checks a built AgentVerse app end to end, without anyone looking at the screen.
//
// Starts the app with a fresh, throwaway data folder and Chromium's remote-debugging port, then
// drives the page through the DevTools protocol (Node's built-in fetch and WebSocket, so it
// needs Node 22 or newer and nothing else): reloads it while recording every request and
// console message, reads the world, runs one simulated agent turn, quits the app cleanly and
// checks that the world was saved. With --claude it also stores the deliberately invalid key
// `sk-ant-invalid-smoke-test`, switches one villager to Claude, sends a prompt and expects
// Anthropic to reject it: that proves the bundled Claude Code binary starts from the packaged
// app (one harmless rejected request), and that it does not fall back to another login. The key
// is removed again afterwards. It never reads any real key or credential file.
//
// Usage (from apps/desktop, or via `npm run verify:packaged -w @agentverse/desktop -- ...`):
//   node scripts/verify-packaged.mjs [--app <path> | --unpackaged] [--claude] [--port 9333] [--keep-data]
//
// --app      The packaged app. Defaults to this platform's build in apps/desktop/release:
//            Windows: release/win-unpacked/AgentVerse.exe
//            macOS:   release/mac-arm64/AgentVerse.app (or release/mac/ for Intel builds);
//                     a .app path is accepted and resolved to the binary inside it
//            Linux:   the executable in release/linux-unpacked
// --unpackaged  Instead of a packaged app, run the built app in apps/desktop/out with the
//            repository's Electron (what `npm run build` produces). Tells packaging problems
//            apart from app problems.
// --claude   Also run the invalid-key Claude check (needs network access to api.anthropic.com).
// --port     Remote-debugging port (default 9333). Only bound to 127.0.0.1.
// --keep-data  Leave the temporary data folder in place and print its path.
//
// Exit code 0 when every check passed, 1 otherwise. A Claude turn that SUCCEEDS with the invalid
// key is reported as an isolation failure: stop and investigate.

import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const DUMMY_KEY = 'sk-ant-invalid-smoke-test';
const here = dirname(fileURLToPath(import.meta.url));
const releaseDir = resolve(here, '..', 'release');

// ---------- arguments ----------
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const port = Number(option('--port', '9333'));
const runClaude = flag('--claude');
const keepData = flag('--keep-data');
const unpackaged = flag('--unpackaged');

const results = [];
const record = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
};
const note = (text) => console.log(`      ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function defaultAppPath() {
  if (process.platform === 'win32') return join(releaseDir, 'win-unpacked', 'AgentVerse.exe');
  if (process.platform === 'darwin') {
    const dirs = process.arch === 'arm64' ? ['mac-arm64', 'mac', 'mac-universal'] : ['mac', 'mac-arm64', 'mac-universal'];
    for (const d of dirs) {
      const app = join(releaseDir, d, 'AgentVerse.app');
      if (existsSync(app)) return app;
    }
    return join(releaseDir, dirs[0], 'AgentVerse.app');
  }
  const dir = join(releaseDir, 'linux-unpacked');
  const exe = existsSync(dir) ? readdirSync(dir).find((f) => /agentverse/i.test(f) && !f.includes('.')) : undefined;
  return join(dir, exe ?? 'agentverse');
}

/** A .app bundle resolves to the executable inside it (named after CFBundleExecutable, which electron-builder sets to the product name). */
function executableOf(appPath) {
  if (appPath.endsWith('.app')) {
    const macos = join(appPath, 'Contents', 'MacOS');
    const named = join(macos, basename(appPath, '.app'));
    if (existsSync(named)) return named;
    const files = existsSync(macos) ? readdirSync(macos) : [];
    return files.length > 0 ? join(macos, files[0]) : named;
  }
  return appPath;
}

function verifyPackagedIcon(exe) {
  const name = 'Packaged app carries the AgentVerse icon';
  try {
    if (process.platform === 'darwin') {
      const contents = resolve(dirname(exe), '..');
      const icon = join(contents, 'Resources', 'icon.icns');
      const plist = join(contents, 'Info.plist');
      const declared = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIconFile', 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim();
      record(name, existsSync(icon) && declared === 'icon.icns', `CFBundleIconFile=${declared}, ${existsSync(icon) ? 'found' : 'missing'} ${icon}`);
    } else if (process.platform === 'win32') {
      const archive = join(dirname(exe), 'resources', 'app.asar');
      const icon = join('out', 'renderer', 'app-icon', 'icon.ico');
      const { statFile } = createRequire(import.meta.url)('@electron/asar');
      record(name, statFile(archive, icon).size > 0, icon);
    }
  } catch (error) {
    record(name, false, error instanceof Error ? error.message : String(error));
  }
}

// ---------- a minimal DevTools protocol client ----------
class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString());
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${msg.error.message} (${msg.error.code})`));
        else p.resolve(msg.result);
      } else {
        for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params);
      }
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', () => rej(new Error(`Cannot connect to ${url}`)), { once: true });
    });
    return new Cdp(ws);
  }
  send(method, params = {}) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`${method} timed out`));
      }, 30_000);
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  /** Evaluates an expression in the page (awaiting promises) and returns its JSON value. */
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    }
    return r.result.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {
      // Already closed.
    }
  }
}

async function waitFor(what, fn, timeoutMs, intervalMs = 300) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${what}${last instanceof Error ? `: ${last.message}` : ''}`);
}

// ---------- the app process ----------
function startApp(exe, extraArgs, dataDir) {
  const env = { ...process.env, AGENTVERSE_DATA_DIR: dataDir };
  // Never hand the app a key from this shell; the check stores its own dummy key through the UI API.
  for (const name of Object.keys(env)) {
    if (/^(ANTHROPIC_|CLAUDE)/i.test(name) || name === 'ELECTRON_RUN_AS_NODE' || name === 'ELECTRON_RENDERER_URL') delete env[name];
  }
  // On macOS, safeStorage keeps its encryption key in the login Keychain, and every rebuild gives
  // the ad-hoc signed app a new code hash, so macOS asks again for Keychain access the first time a
  // key is saved or used (the --claude check's dummy key). Unattended, that dialog blocks the save,
  // and a quit while it is pending hangs. Chromium's mock keychain keeps this run, and the dummy key,
  // out of the real Keychain; real Keychain behaviour is checked by hand (brief, section 7).
  const platformArgs = process.platform === 'darwin' ? ['--use-mock-keychain'] : [];
  // Muted: the check only needs the sound files to load, and it must never make noise on the
  // owner's machine, whatever the hour.
  const child = spawn(exe, [...extraArgs, ...platformArgs, '--mute-audio', `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Own process group on macOS and Linux, so the whole tree can be stopped if it hangs.
    detached: process.platform !== 'win32',
  });
  const log = [];
  const collect = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) if (line.trim() !== '') log.push(line);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const exited = new Promise((res) => child.on('exit', (code, signal) => res({ code, signal })));
  return { child, log, exited };
}

function killTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

const exitedWithin = (exited, ms) => Promise.race([exited.then((r) => r), sleep(ms).then(() => undefined)]);

// ---------- the checks ----------
async function main() {
  let exe;
  let extraArgs = [];
  if (unpackaged) {
    // Loaded from Node, the `electron` package's main export is the path of its binary.
    exe = createRequire(import.meta.url)('electron');
    extraArgs = [resolve(here, '..')];
    if (!existsSync(resolve(here, '..', 'out', 'main', 'index.js'))) {
      console.error('No built app in apps/desktop/out. Run `npm run build` first.');
      process.exit(1);
    }
  } else {
    exe = executableOf(resolve(option('--app', defaultAppPath())));
    if (!existsSync(exe)) {
      console.error(`No app at ${exe}. Run \`npm run package\` first, or pass --app.`);
      process.exit(1);
    }
    verifyPackagedIcon(exe);
  }
  const dataDir = mkdtempSync(join(tmpdir(), 'agentverse-verify-'));
  console.log(`App:        ${exe}${extraArgs.length > 0 ? ` ${extraArgs.join(' ')}` : ''}`);
  console.log(`Data:       ${dataDir}`);
  console.log(`Debug port: 127.0.0.1:${port}`);
  console.log('');

  const app = startApp(exe, extraArgs, dataDir);
  let cdp;
  let quitCleanly = false;
  try {
    // 1. The page, from the packaged files.
    const target = await waitFor(
      'the village page on the debugging port',
      async () => {
        if (app.child.exitCode !== null) throw new Error('the app exited');
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        return list.find((t) => t.type === 'page' && t.url.startsWith('app://'));
      },
      30_000,
    );
    record('Page served from the app:// scheme', target.url === 'app://village/index.html', target.url);
    cdp = await Cdp.connect(target.webSocketDebuggerUrl);

    // 2. Reload while recording every request and console message, so nothing from start-up is missed.
    const requests = new Map();
    const failures = [];
    const consoleErrors = [];
    let lastNetwork = Date.now();
    cdp.on('Network.requestWillBeSent', (p) => {
      requests.set(p.requestId, { url: p.request.url, status: undefined });
      lastNetwork = Date.now();
    });
    cdp.on('Network.responseReceived', (p) => {
      const r = requests.get(p.requestId);
      if (r) r.status = p.response.status;
      if (p.response.status >= 400) failures.push(`${p.response.status} ${p.response.url}`);
      lastNetwork = Date.now();
    });
    cdp.on('Network.loadingFailed', (p) => {
      if (!p.canceled) failures.push(`${p.errorText} ${requests.get(p.requestId)?.url ?? p.requestId}`);
      lastNetwork = Date.now();
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error' || p.type === 'assert') consoleErrors.push(p.args.map((a) => a.value ?? a.description ?? '').join(' '));
    });
    cdp.on('Runtime.exceptionThrown', (p) => consoleErrors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text));
    cdp.on('Log.entryAdded', (p) => {
      if (p.entry.level === 'error') consoleErrors.push(`${p.entry.text} ${p.entry.url ?? ''}`.trim());
    });
    let loaded = false;
    cdp.on('Page.loadEventFired', () => {
      loaded = true;
    });
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitFor('the page to load', () => loaded, 30_000, 100);
    await waitFor('the village bridge', () => cdp.eval(`typeof window.village?.getWorld === 'function'`), 15_000);
    // Wait until the network has been quiet for two seconds (textures load after the world arrives).
    await waitFor('network to settle', () => Date.now() - lastNetwork > 2000, 30_000, 250);

    const all = [...requests.values()];
    const manifest = all.find((r) => /\/manifest\.json$/.test(r.url));
    const characterImages = all.filter((r) => /\/characters\/.+\.png$/.test(r.url));
    const images = all.filter((r) => /\.png$/.test(r.url));
    record('Art manifest loaded', manifest?.status === 200, manifest ? `${manifest.status} ${manifest.url}` : 'never requested');
    record(
      'Villager looks loaded',
      characterImages.length > 0 && characterImages.every((r) => r.status === 200),
      `${characterImages.filter((r) => r.status === 200).length}/${characterImages.length} character images, ${images.length} images in all`,
    );
    // The recorded sounds load only after a click or key, so fetch one of each kind from the page.
    const sounds = await cdp.eval(`Promise.all(['audio/birds.ogg', 'audio/crickets.mp3', 'audio/pick.1.wav'].map((path) =>
      fetch(path).then(async (r) => ({ path, status: r.status, type: r.headers.get('content-type'), bytes: (await r.arrayBuffer()).byteLength }))
        .catch((e) => ({ path, status: 0, type: null, bytes: 0, error: String(e) }))))`);
    record(
      'Sounds load from the app scheme (.ogg, .mp3, .wav)',
      sounds.every((s) => s.status === 200 && s.bytes > 0),
      sounds.map((s) => `${s.path} ${s.status} ${s.type ?? ''} ${s.bytes} bytes${s.error ? ` ${s.error}` : ''}`).join('; '),
    );
    record('No failed requests', failures.length === 0, failures.length ? failures.slice(0, 5).join('; ') : `${all.length} requests`);
    record('No console errors', consoleErrors.length === 0, consoleErrors.length ? consoleErrors.slice(0, 5).join(' | ') : undefined);

    // 3. The world.
    const world = await cdp.eval(`window.village.getWorld().then(w => ({ villagers: w.villagers.length, width: w.width, height: w.height, seed: w.seed }))`);
    record('World has 8 villagers', world.villagers === 8, `${world.villagers} villagers, ${world.width}x${world.height} tiles, seed ${world.seed}`);

    const maps = await cdp.eval(`window.village.getMaps()`);
    const homeTown = maps.ok ? maps.view.base?.find(({ id }) => id === 'home-town') : undefined;
    record('Base maps are bundled', homeTown?.width === 64 && homeTown.height === 40,
      homeTown ? `home-town is ${homeTown.width}x${homeTown.height} tiles` : 'home-town was not listed');

    // 4. One simulated agent turn.
    const snapshot = await cdp.eval(`window.village.getSnapshot()`);
    const simulated = snapshot.villagers.find((v) => v.profile.providerId === 'simulated');
    if (!simulated) {
      record('Simulated agent completes a turn', false, 'no villager on the simulated provider');
    } else {
      const turn = await runTurn(cdp, simulated.profile.id, 'Hello! Please introduce yourself.', 60_000);
      const reply = turn.added.find((e) => e.role === 'assistant');
      record(
        'Simulated agent completes a turn',
        reply !== undefined,
        reply ? `${simulated.profile.name} replied: "${reply.text.slice(0, 60)}${reply.text.length > 60 ? '...' : ''}"` : turn.summary,
      );
    }

    // 5. Optional: the bundled Claude Code binary, with an invalid key.
    if (runClaude) await claudeCheck(cdp, snapshot, app.log);

    // 6. A clean quit saves the world.
    const quitAt = Date.now();
    await cdp.eval(`window.close(), true`).catch(() => undefined);
    cdp.close();
    let exit = await exitedWithin(app.exited, 20_000);
    let how = 'closing the window';
    if (!exit && process.platform !== 'win32') {
      // macOS keeps the app running without windows: ask it to quit the way the OS does.
      process.kill(app.child.pid, 'SIGTERM');
      how = 'closing the window, then SIGTERM';
      exit = await exitedWithin(app.exited, 20_000);
    }
    quitCleanly = exit !== undefined;
    record('App quit cleanly', quitCleanly, exit ? `after ${how}, exit code ${exit.code ?? exit.signal}` : 'still running 40 s after asking it to quit');
    const worldFile = join(dataDir, 'world.json');
    const savedOnQuit = existsSync(worldFile) && statSync(worldFile).mtimeMs >= quitAt - 1000;
    record('world.json saved on quit', savedOnQuit, existsSync(worldFile) ? `${statSync(worldFile).size} bytes` : 'missing');
    const stopped = app.log.some((l) => l.includes('Village stopped; world and director saved.'));
    record('Shutdown completed (log line)', stopped, stopped ? undefined : 'no "Village stopped" line in the app output');
  } catch (e) {
    record('Run', false, e instanceof Error ? e.message : String(e));
  } finally {
    cdp?.close();
    if (!quitCleanly) killTree(app.child);
    await exitedWithin(app.exited, 10_000);
    console.log('');
    console.log('App output (main process):');
    for (const line of app.log.slice(-40)) console.log(`  | ${line}`);
    if (keepData) {
      console.log(`\nData folder kept: ${dataDir}`);
    } else {
      for (let i = 0; i < 10; i++) {
        try {
          rmSync(dataDir, { recursive: true, force: true });
          break;
        } catch {
          await sleep(500); // Windows can hold files briefly after a process exits.
        }
      }
    }
  }

  const failed = results.filter((r) => !r.ok);
  console.log('');
  console.log(failed.length === 0 ? `ALL ${results.length} CHECKS PASSED` : `${failed.length} OF ${results.length} CHECKS FAILED: ${failed.map((f) => f.name).join('; ')}`);
  process.exitCode = failed.length === 0 ? 0 : 1;
}

/** Sends a prompt and waits until the turn is over, answering any approval request with "deny". */
async function runTurn(cdp, id, prompt, timeoutMs) {
  const before = await cdp.eval(`window.village.getSnapshot()`);
  const villager = before.villagers.find((v) => v.profile.id === id);
  if (villager.activity === 'dormant') await cdp.eval(`window.village.wake(${JSON.stringify(id)})`);
  const known = new Set(villager.journal.map((e) => e.id));
  await cdp.eval(`window.village.sendPrompt(${JSON.stringify(id)}, ${JSON.stringify(prompt)})`);
  let current;
  try {
    await waitFor(
      'the turn to finish',
      async () => {
        const snap = await cdp.eval(`window.village.getSnapshot()`);
        current = snap.villagers.find((v) => v.profile.id === id);
        if (current.activity === 'waiting-approval' && current.pendingPermission) {
          note(`approval requested (${current.pendingPermission.summary}); denying`);
          await cdp.eval(
            `window.village.resolvePermission(${JSON.stringify(id)}, ${JSON.stringify(current.pendingPermission.id)}, { behavior: 'deny', message: 'verification run' })`,
          );
          return false;
        }
        return current.activity === 'idle' || current.activity === 'has-result';
      },
      timeoutMs,
      400,
    );
  } catch (e) {
    note(e.message);
  }
  if (current?.activity === 'has-result') await cdp.eval(`window.village.markResultSeen(${JSON.stringify(id)})`);
  const added = (current?.journal ?? []).filter((e) => !known.has(e.id));
  return { added, activity: current?.activity, summary: `activity ${current?.activity}; new journal: ${added.map((e) => `${e.role}: ${e.text.slice(0, 80)}`).join(' / ')}` };
}

async function claudeCheck(cdp, snapshot, appLog) {
  const villager = snapshot.villagers[snapshot.villagers.length - 1];
  const id = villager.profile.id;
  const originalProvider = villager.profile.providerId;
  const executableLine = appLog.find((l) => l.includes('[village] Claude Code:'));
  if (unpackaged) {
    note('Unpackaged: the SDK finds Claude Code in node_modules by itself.');
  } else {
    record(
      'Packaged app found the unpacked Claude Code binary',
      executableLine !== undefined && executableLine.includes('app.asar.unpacked'),
      executableLine ? executableLine.replace(/^.*Claude Code: /, '') : 'no "Claude Code:" line in the app output (is this a packaged app?)',
    );
  }
  const stored = await cdp.eval(`window.village.setApiKey('anthropic', ${JSON.stringify(DUMMY_KEY)})`);
  if (!stored.encryptionAvailable || !stored.anthropic) {
    record('Claude check: dummy key stored', false, `encryptionAvailable=${stored.encryptionAvailable}, anthropic=${stored.anthropic}`);
    return;
  }
  try {
    await cdp.eval(`window.village.updateVillager(${JSON.stringify(id)}, { providerId: 'claude' })`);
    const started = Date.now();
    const turn = await runTurn(cdp, id, 'Reply with the single word: ok', 120_000);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const errors = turn.added.filter((e) => e.role === 'system' && /error/i.test(e.text));
    const authError = errors.find((e) => /auth|401|invalid.{0,20}(api.?)?key|x-api-key/i.test(e.text));
    const replied = turn.added.some((e) => e.role === 'assistant');
    if (replied && !authError) {
      record('ISOLATION: Claude turn must fail with the invalid key', false, `THE TURN SUCCEEDED. Claude Code used credentials other than the dummy key. Stop and investigate. ${turn.summary}`);
    } else {
      record(
        'Claude Code ran and Anthropic rejected the invalid key',
        authError !== undefined,
        authError ? `${seconds} s: "${authError.text.split('\n')[0].slice(0, 140)}"` : turn.summary,
      );
    }
  } finally {
    const cleared = await cdp.eval(`window.village.clearApiKey('anthropic')`);
    await cdp.eval(`window.village.updateVillager(${JSON.stringify(id)}, { providerId: ${JSON.stringify(originalProvider)} })`).catch(() => undefined);
    record('Dummy key removed again', cleared.anthropic === false);
  }
}

await main();
