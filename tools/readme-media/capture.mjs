// Captures README stills and clips from the browser preview with headless Edge.
// Usage: node tools/readme-media/capture.mjs [hero|search|chat|helpers|stills|build]
import { spawn, execFile } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { GIFEncoder, quantize, applyPalette } = require('gifenc');
const { PNG } = require('pngjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'docs', 'images');
const PREVIEW = 'http://localhost:5273';
const WIDTH = 1280;
const HEIGHT = 720;
const EDGE = process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CALL_MS = 6000;
const SHOT_MS = 8000;
/** The README shows clips at 640 px or narrower, so wider captures are halved before encoding. */
const CLIP_WIDTH = 640;
const IDEAL_BYTES = 3 * 1024 * 1024;
const MAX_BYTES = 5 * 1024 * 1024;
/** The palette slot that means "same as the frame before". */
const UNCHANGED = 255;

const SCENES = ['hero', 'search', 'chat', 'helpers', 'stills', 'build'];
const STILLS = [
  ['village-day.png', 'time=day'],
  ['village-dusk.png', 'time=dusk'],
  ['village-night.png', 'time=night'],
  ['village-rain.png', 'time=day&weather=rain'],
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout: ${label} after ${ms}ms`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function starter(query) {
  return `${PREVIEW}/?scenario=starter&seed=3&${query}`;
}

const TOWN = `${PREVIEW}/?scenario=town&seed=3&time=day`;
const HELPERS = `${PREVIEW}/?scenario=subagents&seed=3`;

function messageCountExpression() {
  return `document.querySelectorAll('.chat-panel ol.conversation-list:not(.conversation-live) > li.msg').length`;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function killTree(pid) {
  return new Promise((resolve) => {
    if (!pid) {
      resolve();
      return;
    }
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve());
      return;
    }
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
    resolve();
  });
}

class Browser {
  constructor(edge, profile, ws) {
    this.edge = edge;
    this.profile = profile;
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    ws.onmessage = (event) => {
      const raw = typeof event.data === 'string' ? event.data : String(event.data);
      let message;
      try { message = JSON.parse(raw); } catch { return; }
      if (message.id && this.pending.has(message.id)) {
        const done = this.pending.get(message.id);
        this.pending.delete(message.id);
        done(message);
      }
    };
    ws.onclose = () => {
      for (const [, done] of this.pending) done({ error: { message: 'socket closed' } });
      this.pending.clear();
    };
  }

  send(method, params = {}, ms = CALL_MS) {
    return withTimeout(new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, (message) => {
        if (message.error) reject(new Error(`${method}: ${JSON.stringify(message.error)}`));
        else resolve(message.result);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    }), ms, method);
  }

  async eval(expression) {
    const payload = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (payload.exceptionDetails) {
      const details = payload.exceptionDetails;
      throw new Error(details.exception?.description || details.text || 'page eval failed');
    }
    return payload.result?.value;
  }

  async screenshot() {
    const payload = await this.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
      clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT, scale: 1 },
    }, SHOT_MS);
    if (!payload?.data) throw new Error('screenshot returned no data');
    return Buffer.from(payload.data, 'base64');
  }

  async mouse(type, x, y, extra = {}) {
    await this.send('Input.dispatchMouseEvent', {
      type,
      x: Math.round(x),
      y: Math.round(y),
      button: 'none',
      buttons: 0,
      clickCount: 0,
      pointerType: 'mouse',
      ...extra,
    });
  }

  async middleDown(x, y) {
    await this.mouse('mouseMoved', x, y);
    await this.mouse('mousePressed', x, y, { button: 'middle', buttons: 4, clickCount: 1 });
  }

  async middleMove(x, y) {
    await this.mouse('mouseMoved', x, y, { button: 'middle', buttons: 4 });
  }

  async middleUp(x, y) {
    await this.mouse('mouseReleased', x, y, { button: 'middle', buttons: 0, clickCount: 1 });
  }

  async leftClick(x, y) {
    await this.mouse('mouseMoved', x, y);
    await this.mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
    await this.mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
  }

  async key(key, code, vk) {
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }

  async insert(text) {
    await this.send('Input.insertText', { text });
  }

  async goto(url) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false,
    });
    await this.send('Page.navigate', { url });
    await sleep(9000);
    const state = await this.eval(`(() => {
      const canvas = document.querySelector('#stage canvas');
      return {
        href: location.href,
        w: innerWidth,
        h: innerHeight,
        hidden: document.visibilityState,
        canvas: canvas ? canvas.width + 'x' + canvas.height : null,
      };
    })()`);
    console.log('page', JSON.stringify(state));
    if (!state?.canvas) throw new Error(`village did not draw at ${url}`);
    if (state.w !== WIDTH || state.h !== HEIGHT) throw new Error(`viewport ${state.w}x${state.h}, expected ${WIDTH}x${HEIGHT}`);
  }

  async close() {
    if (this.closed) return;
    this.closed = true;
    try { this.ws.close(); } catch { /* already closed */ }
    const pid = this.edge?.pid;
    await killTree(pid);
    try { this.edge.kill(); } catch { /* already closed */ }
    await sleep(400);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        rmSync(this.profile, { recursive: true, force: true });
        return;
      } catch {
        await sleep(300);
      }
    }
  }
}

async function launch() {
  const ping = await fetch(PREVIEW, { signal: AbortSignal.timeout(4000) });
  if (!ping.ok) throw new Error(`preview returned ${ping.status}`);
  const port = await freePort();
  const profile = mkdtempSync(path.join(tmpdir(), 'agentverse-edge-'));
  const edge = spawn(EDGE, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    `--window-size=${WIDTH},${HEIGHT}`,
    '--force-device-scale-factor=1',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--mute-audio',
    '--enable-unsafe-swiftshader',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  let spawnError;
  edge.on('error', (error) => { spawnError = error; });
  const browser = await connect(edge, profile, port, () => spawnError).catch(async (error) => {
    await killTree(edge.pid);
    try { edge.kill(); } catch { /* already closed */ }
    rmSync(profile, { recursive: true, force: true });
    throw error;
  });
  await browser.send('Runtime.enable');
  await browser.send('Page.enable');
  await browser.send('Page.bringToFront');
  try { await browser.send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch { /* optional */ }
  return browser;
}

async function connect(edge, profile, port, spawnError) {
  const deadline = Date.now() + 20000;
  let page;
  while (Date.now() < deadline && !page) {
    if (spawnError()) throw spawnError();
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
      const list = await response.json();
      page = list.find((entry) => entry.type === 'page' && entry.webSocketDebuggerUrl);
    } catch { /* Edge is still starting */ }
    if (!page) await sleep(200);
  }
  if (!page) throw new Error('Edge did not expose a page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await withTimeout(new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('devtools socket failed'));
  }), 5000, 'websocket');
  return new Browser(edge, profile, ws);
}

class Reel {
  constructor() {
    this.frames = [];
    this.start = performance.now();
  }

  async shot(browser) {
    const t = performance.now() - this.start;
    const png = await browser.screenshot();
    this.frames.push({ t, png });
  }

  async hold(browser, ms) {
    const end = performance.now() + ms;
    let next = performance.now();
    while (performance.now() < end) {
      const wait = next - performance.now();
      if (wait > 12) await sleep(wait);
      if (performance.now() >= end) break;
      await this.shot(browser);
      next += 100;
    }
  }

  elapsed() {
    return performance.now() - this.start;
  }
}

function decodeFrame(frame) {
  const png = PNG.sync.read(frame.png);
  const data = new Uint8Array(png.data.length);
  data.set(png.data);
  return { t: frame.t, width: png.width, height: png.height, data };
}

function diffRatio(a, b) {
  const pixels = Math.floor(Math.min(a.length, b.length) / 4);
  let changed = 0;
  for (let index = 0; index < pixels; index++) {
    const offset = index * 4;
    if (a[offset] !== b[offset] || a[offset + 1] !== b[offset + 1] || a[offset + 2] !== b[offset + 2]) changed++;
  }
  return changed / pixels;
}

function cropFrame(frame, x, y, width, height) {
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * frame.width + x) * 4;
    data.set(frame.data.subarray(from, from + width * 4), row * width * 4);
  }
  return { t: frame.t, width, height, data };
}

/** Half the size, each pixel the average of four: nearest-neighbour would break up the interface text. */
function scaleHalf(frame) {
  const width = frame.width >> 1;
  const height = frame.height >> 1;
  const data = new Uint8Array(width * height * 4);
  const row = frame.width * 4;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (y * 2 * frame.width + x * 2) * 4;
      const dest = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const at = source + channel;
        data[dest + channel] = (frame.data[at] + frame.data[at + 4] + frame.data[at + row] + frame.data[at + row + 4] + 2) >> 2;
      }
      data[dest + 3] = 255;
    }
  }
  return { ...frame, width, height, data };
}

function fitWidth(frame) {
  let fitted = frame;
  while (fitted.width > CLIP_WIDTH) fitted = scaleHalf(fitted);
  return fitted;
}

function limitFps(frames, fps) {
  if (frames.length < 3) return frames;
  const gap = 1000 / fps;
  const kept = [frames[0]];
  let last = frames[0].t;
  for (let index = 1; index < frames.length - 1; index++) {
    if (frames[index].t - last >= gap - 8) {
      kept.push(frames[index]);
      last = frames[index].t;
    }
  }
  kept.push(frames[frames.length - 1]);
  return kept;
}

function withDelays(frames) {
  return frames.map((frame, index) => {
    const next = frames[index + 1];
    const previous = frames[index - 1];
    const raw = next ? next.t - frame.t : (previous ? frame.t - previous.t : 100);
    return { ...frame, delay: Math.max(20, Math.round(raw)) };
  });
}

function clampDuration(frames) {
  let sum = frames.reduce((total, frame) => total + frame.delay, 0);
  if (sum < 3000 || sum > 12000) throw new Error(`clip duration ${Math.round(sum)}ms is outside 3s to 12s`);
  if (sum > 8000) {
    const scale = 8000 / sum;
    frames = frames.map((frame) => ({ ...frame, delay: Math.max(20, Math.round(frame.delay * scale)) }));
    sum = frames.reduce((total, frame) => total + frame.delay, 0);
    console.log(`clamped duration to ${sum}ms`);
  }
  if (sum < 4000) {
    const last = frames[frames.length - 1];
    frames = frames.slice(0, -1).concat([{ ...last, delay: last.delay + (4000 - sum) }]);
  }
  return frames;
}

function paletteFrom(frames) {
  const picks = [];
  for (let index = 0; index < 6; index++) picks.push(Math.round((index * (frames.length - 1)) / 5));
  const chosen = [...new Set(picks)];
  const step = 4;
  let count = 0;
  for (const index of chosen) {
    const frame = frames[index];
    count += Math.ceil(frame.width / step) * Math.ceil(frame.height / step);
  }
  const sample = new Uint8Array(count * 4);
  let offset = 0;
  for (const index of chosen) {
    const frame = frames[index];
    for (let y = 0; y < frame.height; y += step) {
      for (let x = 0; x < frame.width; x += step) {
        const pixel = (y * frame.width + x) * 4;
        sample[offset++] = frame.data[pixel];
        sample[offset++] = frame.data[pixel + 1];
        sample[offset++] = frame.data[pixel + 2];
        sample[offset++] = frame.data[pixel + 3];
      }
    }
  }
  const exact = new Uint8Array(offset);
  exact.set(sample.subarray(0, offset));
  // One slot short of full: the last is kept for pixels that did not change.
  return quantize(exact, UNCHANGED);
}

function encodeGif(frames) {
  const timed = clampDuration(withDelays(frames));
  const colours = paletteFrom(timed);
  const palette = [...colours];
  while (palette.length <= UNCHANGED) palette.push([0, 0, 0]);
  const gif = GIFEncoder();
  let shown;
  for (let index = 0; index < timed.length; index++) {
    const frame = timed[index];
    const pixels = applyPalette(frame.data, colours);
    // After the first frame, only what changed is written; the rest shows through from before.
    const written = shown ? pixels.map((colour, at) => (colour === shown[at] ? UNCHANGED : colour)) : pixels;
    shown = pixels;
    gif.writeFrame(written, frame.width, frame.height, {
      palette: index === 0 ? palette : null,
      delay: frame.delay,
      repeat: 0,
      transparent: index > 0,
      transparentIndex: UNCHANGED,
      dispose: 1,
    });
  }
  gif.finish();
  return { bytes: Buffer.from(gif.bytes()), frames: timed, colors: colours.length };
}

function fitGif(frames) {
  const sized = frames.map(fitWidth);
  let encoded = encodeGif(sized);
  let how = 'captured';
  if (encoded.bytes.length > IDEAL_BYTES) {
    encoded = encodeGif(limitFps(sized, 8));
    how = '8fps';
  }
  if (encoded.bytes.length > MAX_BYTES) {
    throw new Error(`gif is ${encoded.bytes.length} bytes at 8 frames a second`);
  }
  return { ...encoded, how };
}

function inspectGif(buf) {
  const signature = buf.toString('ascii', 0, 6);
  if (signature !== 'GIF89a' && signature !== 'GIF87a') throw new Error(`not a gif (${signature})`);
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  let pos = 13;
  if (buf[10] & 0x80) pos += (2 << (buf[10] & 7)) * 3;
  let frames = 0;
  let durationCs = 0;
  let pending = 0;
  while (pos < buf.length) {
    const marker = buf[pos++];
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = buf[pos++];
      if (label === 0xf9) {
        const size = buf[pos++];
        pending = buf.readUInt16LE(pos + 1);
        pos += size;
        if (buf[pos] === 0) pos++;
      } else {
        while (pos < buf.length) {
          const block = buf[pos++];
          if (block === 0) break;
          pos += block;
        }
      }
      continue;
    }
    if (marker === 0x2c) {
      frames++;
      durationCs += pending;
      pending = 0;
      const packed = buf[pos + 8];
      pos += 9;
      if (packed & 0x80) pos += (2 << (packed & 7)) * 3;
      pos++;
      while (pos < buf.length) {
        const block = buf[pos++];
        if (block === 0) break;
        pos += block;
      }
      continue;
    }
    throw new Error(`bad gif marker ${marker} at ${pos - 1}`);
  }
  return {
    width,
    height,
    frames,
    durationMs: durationCs * 10,
    loops: buf.includes(Buffer.from('NETSCAPE2.0')),
  };
}

function writeGif(name, reelFrames, mutate) {
  let decoded = reelFrames.map(decodeFrame);
  const first = decoded[0];
  if (first.width !== WIDTH || first.height !== HEIGHT) {
    throw new Error(`${name} frame is ${first.width}x${first.height}`);
  }
  if (mutate) decoded = mutate(decoded);
  const fitted = fitGif(decoded);
  const diff = diffRatio(fitted.frames[0].data, fitted.frames[fitted.frames.length - 1].data);
  const file = path.join(OUT, name);
  writeFileSync(file, fitted.bytes);
  const info = inspectGif(fitted.bytes);
  const size = statSync(file).size;
  if (!info.loops) throw new Error(`${name} does not loop`);
  if (info.frames < 2 || info.durationMs < 4000 || info.durationMs > 8000) {
    unlinkSync(file);
    throw new Error(`${name} file is ${info.frames} frames and ${info.durationMs}ms`);
  }
  return {
    file: name,
    bytes: size,
    frames: info.frames,
    durationMs: info.durationMs,
    width: info.width,
    height: info.height,
    diff: Number(diff.toFixed(4)),
    how: fitted.how,
    colors: fitted.colors,
  };
}

async function pan(browser, reel, direction) {
  const x0 = direction > 0 ? 1000 : 280;
  const y0 = direction > 0 ? 560 : 280;
  const dx = direction * -500;
  const dy = direction * -200;
  const ms = 5000;
  await browser.middleDown(x0, y0);
  const started = performance.now();
  let next = started;
  while (performance.now() - started < ms) {
    const wait = next - performance.now();
    if (wait > 12) await sleep(wait);
    const u = Math.min(1, (performance.now() - started) / ms);
    await browser.middleMove(x0 + dx * u, y0 + dy * u);
    if (performance.now() - started < ms) await reel.shot(browser);
    next += 100;
  }
  await sleep(120);
  await browser.middleUp(x0 + dx, y0 + dy);
}

async function sceneHero(browser) {
  let last;
  for (const direction of [1, -1]) {
    try {
      await browser.goto(starter('time=day'));
      const reel = new Reel();
      await reel.hold(browser, 1000);
      await pan(browser, reel, direction);
      await reel.hold(browser, 1000);
      const report = writeGif('hero.gif', reel.frames);
      if (report.diff <= 0.2) throw new Error(`hero changed ${report.diff}, need more than 0.2 (direction ${direction})`);
      report.check = 'pan changed more than 20%';
      report.direction = direction > 0 ? 'east-south' : 'west-north';
      return report;
    } catch (error) {
      last = error;
      console.error('hero attempt failed:', error.message);
      try { unlinkSync(path.join(OUT, 'hero.gif')); } catch { /* not written */ }
    }
  }
  throw last;
}

async function focusSearch(browser) {
  const box = await browser.eval(`(() => {
    const input = document.querySelector('.village-search input');
    const toggle = document.querySelector('.village-search-toggle');
    if (toggle && !toggle.hidden) toggle.click();
    const rect = input.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, w: rect.width, h: rect.height };
  })()`);
  if (!box || box.w < 2) throw new Error(`search field has no box (${JSON.stringify(box)})`);
  await browser.leftClick(box.x, box.y);
  const active = await browser.eval(`document.activeElement === document.querySelector('.village-search input')`);
  if (!active) throw new Error('search did not focus');
}

async function openSearchMatch(browser, reel) {
  await focusSearch(browser);
  for (const letter of 'release') {
    await browser.insert(letter);
    if (reel) await reel.shot(browser);
    else await sleep(60);
  }
  const typed = await browser.eval(`document.querySelector('.village-search input').value`);
  if (typed !== 'release') throw new Error(`search field is "${typed}"`);
  let rows = 0;
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline) {
    rows = await browser.eval(`document.querySelectorAll('#village-search-results .village-search-row').length`);
    if (rows >= 1) break;
    if (reel) await reel.shot(browser);
    await sleep(80);
  }
  if (rows < 1) throw new Error('search showed no rows for release');
  if (reel) await reel.hold(browser, 1000);
  else await sleep(200);
  await browser.key('ArrowDown', 'ArrowDown', 40);
  if (reel) await reel.shot(browser);
  await sleep(150);
  const active = await browser.eval(`document.querySelector('.village-search input').getAttribute('aria-activedescendant')`);
  await browser.key('Enter', 'Enter', 13);
  if (reel) await reel.shot(browser);
  let open = false;
  const openedBy = Date.now() + 2000;
  while (Date.now() < openedBy) {
    open = await browser.eval(`!!document.querySelector('.chat-panel.open')`);
    if (open) break;
    await sleep(80);
  }
  if (!open) throw new Error('chat panel did not open');
  return { rows, active: active ?? null };
}

async function sceneSearch(browser) {
  await browser.goto(TOWN);
  const reel = new Reel();
  await reel.hold(browser, 700);
  const found = await openSearchMatch(browser, reel);
  await reel.hold(browser, 2000);
  const report = writeGif('search.gif', reel.frames);
  if (report.diff <= 0.2) {
    try { unlinkSync(path.join(OUT, 'search.gif')); } catch { /* already gone */ }
    throw new Error(`search changed ${report.diff}, need more than 0.2`);
  }
  report.check = `rows before Enter: ${found.rows}; chat panel open after Enter; active ${found.active}; panel changed more than 20%`;
  report.rowsBeforeEnter = found.rows;
  report.chatOpen = true;
  return report;
}

async function sceneChat(browser, alreadyOpen) {
  if (!alreadyOpen) {
    await browser.goto(TOWN);
    await openSearchMatch(browser, null);
    await sleep(400);
  }
  const before = await browser.eval(messageCountExpression());
  const box = await browser.eval(`(() => {
    const field = document.querySelector('textarea.chat-prompt');
    const rect = field.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + Math.min(rect.height / 2, 24), w: rect.width, h: rect.height };
  })()`);
  if (!box || box.w < 2) throw new Error('chat box has no box');
  await browser.leftClick(box.x, box.y);
  const focused = await browser.eval(`document.activeElement === document.querySelector('textarea.chat-prompt')`);
  if (!focused) throw new Error('chat box did not focus');
  const reel = new Reel();
  const prompt = 'Summarise what changed today';
  for (let index = 0; index < prompt.length; index += 2) {
    await browser.insert(prompt.slice(index, index + 2));
    await reel.shot(browser);
  }
  const typed = await browser.eval(`document.querySelector('textarea.chat-prompt').value`);
  if (typed !== prompt) throw new Error(`chat box is "${typed}"`);
  await browser.key('Enter', 'Enter', 13);
  await reel.shot(browser);
  let after = before;
  while (reel.elapsed() < 6400) {
    after = await browser.eval(messageCountExpression());
    await reel.shot(browser);
    if (after >= before + 2) break;
    await sleep(90);
  }
  if (after < before + 2) {
    while (reel.elapsed() < 7800) {
      after = await browser.eval(messageCountExpression());
      await reel.shot(browser);
      if (after >= before + 2) break;
      await sleep(90);
    }
  }
  const remain = Math.min(1500, 8000 - reel.elapsed());
  if (after >= before + 2 && remain > 200) await reel.hold(browser, remain);
  if (reel.elapsed() < 4000) await reel.hold(browser, 4000 - reel.elapsed());
  if (after < before + 2) throw new Error(`chat messages ${before} -> ${after}`);
  const report = writeGif('chat.gif', reel.frames);
  report.check = `messages ${before} -> ${after} (grew by ${after - before})`;
  report.messagesBefore = before;
  report.messagesAfter = after;
  return report;
}

function centerCrop(frames) {
  const width = 640;
  const height = 400;
  const x = Math.round((frames[0].width - width) / 2);
  const y = Math.round((frames[0].height - height) / 2);
  return frames.map((frame) => cropFrame(frame, x, y, width, height));
}

async function sceneHelpers(browser) {
  await browser.goto(HELPERS);
  const reel = new Reel();
  await reel.hold(browser, 5000);
  let cropped = true;
  const report = writeGif('helpers.gif', reel.frames, (frames) => {
    const region = centerCrop(frames);
    const changed = diffRatio(region[0].data, region[region.length - 1].data);
    console.log(`helpers center crop diff ${changed.toFixed(4)}`);
    if (changed >= 0.01) return region;
    cropped = false;
    return frames;
  });
  if (report.diff < 0.01) {
    try { unlinkSync(path.join(OUT, 'helpers.gif')); } catch { /* already gone */ }
    throw new Error(`helpers changed ${report.diff}, need at least 1%`);
  }
  report.check = `motion at least 1% (${cropped ? '640x400 center crop' : 'full view'})`;
  report.crop = cropped ? 'center-640x400' : 'full';
  return report;
}

async function sceneStills(browser, names) {
  const wanted = new Set(names);
  const reports = [];
  const decoded = new Map();
  for (const [file, query] of STILLS) {
    const stem = file.replace(/\.png$/, '');
    if (wanted.size && !wanted.has('stills') && !wanted.has(stem)) continue;
    await browser.goto(starter(query));
    const png = await browser.screenshot();
    const frame = decodeFrame({ t: 0, png });
    if (frame.width !== WIDTH || frame.height !== HEIGHT) {
      throw new Error(`${file} is ${frame.width}x${frame.height}`);
    }
    const target = path.join(OUT, file);
    writeFileSync(target, png);
    decoded.set(stem, frame);
    reports.push({ file, bytes: statSync(target).size, width: frame.width, height: frame.height, check: '1280x720 png' });
    console.log('still', file, reports[reports.length - 1].bytes);
  }
  if (decoded.has('village-day') && decoded.has('village-night')) {
    const night = diffRatio(decoded.get('village-day').data, decoded.get('village-night').data);
    console.log(`day vs night diff ${night.toFixed(4)}`);
    if (night < 0.1) throw new Error(`day and night look alike (${night})`);
  }
  if (decoded.has('village-day') && decoded.has('village-rain')) {
    const rain = diffRatio(decoded.get('village-day').data, decoded.get('village-rain').data);
    console.log(`day vs rain diff ${rain.toFixed(4)}`);
    if (rain < 0.02) throw new Error(`day and rain look alike (${rain})`);
  }
  return reports;
}

async function editorState(browser) {
  return browser.eval(`(() => {
    const status = document.querySelector('.editor-status');
    const undo = document.querySelector('.editor-footer button');
    return {
      open: !!document.querySelector('.editor-panel.open'),
      text: status?.textContent ?? '',
      refusal: status?.classList.contains('refusal') ?? true,
      undoDisabled: undo ? undo.disabled : true,
      pressed: document.querySelector('.palette-tile[aria-pressed="true"] .palette-name')?.textContent ?? '',
    };
  })()`);
}

async function choosePiece(browser) {
  const chosen = await browser.eval(`(() => {
    const tiles = [...document.querySelectorAll('.palette-tile')];
    const names = tiles.map((tile) => tile.querySelector('.palette-name')?.textContent ?? '');
    const tile = tiles.find((entry) => entry.querySelector('.palette-name')?.textContent === 'Flowers')
      || tiles.find((entry) => entry.querySelector('.palette-name')?.textContent === 'Tree');
    if (!tile) return { ok: false, names: names.slice(0, 24) };
    tile.scrollIntoView({ block: 'center' });
    tile.click();
    return { ok: true, name: tile.querySelector('.palette-name')?.textContent };
  })()`);
  if (!chosen?.ok) throw new Error(`palette piece missing (${JSON.stringify(chosen?.names)})`);
  await sleep(200);
  return chosen.name;
}

async function findGrass(browser) {
  await browser.key('b', 'KeyB', 66);
  await sleep(600);
  const opened = await editorState(browser);
  if (!opened.open) throw new Error('map editor did not open');
  const piece = await choosePiece(browser);
  const points = [];
  for (let y = 160; y <= 640; y += 120) {
    for (let x = 120; x <= 820; x += 140) points.push([x, y]);
  }
  for (const [x, y] of points) {
    await browser.mouse('mouseMoved', x, y);
    await sleep(180);
    const state = await editorState(browser);
    if (!state.refusal && state.pressed) {
      console.log(`grass at ${x},${y} via ${piece}: ${state.text.slice(0, 140)}`);
      await browser.key('b', 'KeyB', 66);
      await sleep(400);
      return { x, y, piece };
    }
  }
  await browser.key('b', 'KeyB', 66);
  throw new Error('no open grass in view');
}

async function sceneBuild(browser, attempt) {
  await browser.goto(starter('time=day'));
  if (attempt === 2) {
    await browser.middleDown(900, 400);
    for (let step = 1; step <= 12; step++) await browser.middleMove(900 - step * 30, 400);
    await sleep(100);
    await browser.middleUp(540, 400);
    await sleep(300);
  }
  if (attempt === 3) {
    await browser.middleDown(640, 500);
    for (let step = 1; step <= 12; step++) await browser.middleMove(640, 500 - step * 25);
    await sleep(100);
    await browser.middleUp(640, 200);
    await sleep(300);
  }
  const spot = await findGrass(browser);
  const fromX = Math.max(80, Math.min(800, spot.x - 160));
  const fromY = Math.max(150, Math.min(620, spot.y - 80));
  await browser.mouse('mouseMoved', fromX, fromY);
  const reel = new Reel();
  await reel.hold(browser, 500);
  await browser.key('b', 'KeyB', 66);
  await reel.hold(browser, 700);
  const open = await editorState(browser);
  if (!open.open) throw new Error('map editor did not open on camera');
  await choosePiece(browser);
  await reel.shot(browser);
  const steps = 16;
  for (let step = 1; step <= steps; step++) {
    const x = fromX + ((spot.x - fromX) * step) / steps;
    const y = fromY + ((spot.y - fromY) * step) / steps;
    await browser.mouse('mouseMoved', x, y);
    await reel.shot(browser);
    await sleep(40);
  }
  await sleep(200);
  const ready = await editorState(browser);
  if (ready.refusal) throw new Error(`spot became refused: ${ready.text.slice(0, 160)}`);
  await browser.leftClick(spot.x, spot.y);
  await sleep(350);
  const placed = await editorState(browser);
  if (placed.undoDisabled) throw new Error(`nothing was placed: ${placed.text.slice(0, 160)}`);
  await reel.hold(browser, 1500);
  const report = writeGif('build.gif', reel.frames);
  if (report.diff <= 0.2) {
    try { unlinkSync(path.join(OUT, 'build.gif')); } catch { /* already gone */ }
    throw new Error(`build changed ${report.diff}, need more than 0.2`);
  }
  report.check = `placed ${spot.piece} at ${spot.x},${spot.y}; undo available; view changed more than 20%`;
  return report;
}

async function runBuild(browser) {
  const errors = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      console.log(`build attempt ${attempt}`);
      const report = await sceneBuild(browser, attempt);
      return { report, dropped: false };
    } catch (error) {
      errors.push(error.message);
      console.error(`build attempt ${attempt} failed:`, error.message);
      try { unlinkSync(path.join(OUT, 'build.gif')); } catch { /* not written */ }
    }
  }
  return { dropped: true, errors };
}

function wantedScenes(argv) {
  if (argv.length === 0) return new Set(SCENES);
  const known = new Set([...SCENES, ...STILLS.map(([file]) => file.replace(/\.png$/, ''))]);
  for (const name of argv) {
    if (!known.has(name)) throw new Error(`unknown scene ${name}`);
  }
  return new Set(argv);
}

async function main() {
  const wanted = wantedScenes(process.argv.slice(2));
  mkdirSync(OUT, { recursive: true });
  const browser = await launch();
  const reports = [];
  let build = null;
  try {
    if (wanted.has('hero')) {
      console.log('scene hero');
      reports.push(await sceneHero(browser));
    }
    const stillNames = [...wanted].filter((name) => name === 'stills' || name.startsWith('village-'));
    if (stillNames.length) {
      console.log('scene stills');
      reports.push(...await sceneStills(browser, stillNames));
    }
    if (wanted.has('search') || wanted.has('chat')) {
      let opened = false;
      if (wanted.has('search')) {
        console.log('scene search');
        reports.push(await sceneSearch(browser));
        opened = true;
      }
      if (wanted.has('chat')) {
        console.log('scene chat');
        reports.push(await sceneChat(browser, opened));
      }
    }
    if (wanted.has('helpers')) {
      console.log('scene helpers');
      reports.push(await sceneHelpers(browser));
    }
    if (wanted.has('build')) {
      console.log('scene build');
      build = await runBuild(browser);
      if (!build.dropped) reports.push(build.report);
    }
  } finally {
    await browser.close();
  }
  console.log('REPORT');
  console.log(JSON.stringify({ files: reports, build }, null, 2));
  if (build?.dropped) console.log('DROPPED build.gif after 3 attempts:', build.errors.join(' | '));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
