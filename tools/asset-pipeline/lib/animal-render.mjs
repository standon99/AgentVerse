// A tiny renderer for project-made animal sprites.
//
// Each animal is modelled as a handful of ellipsoids (body, head, legs, tail, beak...) in
// animal-local coordinates (x forward, y to the animal's left, z up; pixels; ground at z = 0).
// A frame is ray-cast with an orthographic camera looking north and down (the LPC top-down
// three-quarter view), so the four directions and every animation frame come from one model and
// stay consistent. Shading is light from the upper left, quantised onto 4-step colour ramps
// taken from the Liberated Palette (the LPC palette); then the pipeline's pixel-art rules are
// applied: no anti-aliasing, a darker inner line where one part passes in front of another, and
// a one-pixel selective outline (each material has its own dark outline colour).
import { Img } from './img.mjs';
import { hexRgb } from './pixel.mjs';

const TILT = (36 * Math.PI) / 180; // camera elevation
const D = [0, Math.cos(TILT), -Math.sin(TILT)]; // view direction (into the screen)
const U = [0, Math.sin(TILT), Math.cos(TILT)]; // screen up
const LIGHT = norm([-0.62, -0.42, 0.66]); // from the upper left, a little toward the viewer
const SS = 3; // samples per pixel side
export const HEADING = { e: 0, n: Math.PI / 2, w: Math.PI, s: -Math.PI / 2 };

function norm(v) { const l = Math.hypot(...v); return v.map((x) => x / l); }
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// rotation matrices, row-major 3x3
const rz = (t) => [[Math.cos(t), -Math.sin(t), 0], [Math.sin(t), Math.cos(t), 0], [0, 0, 1]];
const ry = (t) => [[Math.cos(t), 0, Math.sin(t)], [0, 1, 0], [-Math.sin(t), 0, Math.cos(t)]]; // + = forward end down
const rx = (t) => [[1, 0, 0], [0, Math.cos(t), -Math.sin(t)], [0, Math.sin(t), Math.cos(t)]];
const mul = (a, b) => a.map((r) => [0, 1, 2].map((j) => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const apply = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const applyT = (m, v) => [0, 1, 2].map((j) => m[0][j] * v[0] + m[1][j] * v[1] + m[2][j] * v[2]);

// Rotate point p about pivot q by pitch (about the lateral axis) and yaw.
export function pivot(p, q, pitch = 0, yaw = 0) {
  const m = mul(rz(yaw), ry(pitch));
  const d = apply(m, [p[0] - q[0], p[1] - q[1], p[2] - q[2]]);
  return [q[0] + d[0], q[1] + d[1], q[2] + d[2]];
}

// A ramp: { ol: outline hex, c: [hex dark..light] }
export function ramp(ol, ...c) { return { ol: hexRgb(ol), c: c.map(hexRgb) }; }

// Render one frame.
//   spec: { parts: [{ c, r, pitch?, yaw?, roll?, mat, step?, thin?, pattern? }], points: [{ p, mat, step? }],
//           shadow: { cx, rx, ry } | null, water?: true, wake?: { len, phase } }
//   mats: { name: ramp }
//   dir: 'n' | 'w' | 's' | 'e'; frame { w, h, ax, ay } (ax, ay = ground point under the animal)
export function renderAnimal(spec, mats, dir, frame) {
  const H = rz(HEADING[dir]);
  // Seen from the front or back, the body is drawn a little shorter and wider (as LPC
  // characters are), so it reads as an animal rather than a post.
  const [fx, wy] = dir === 'n' || dir === 's' ? spec.frontScale || [0.8, 1.3] : [1, 1];
  const toLocal = (v) => { const l = applyT(H, v); return [l[0] / fx, l[1] / wy, l[2]]; };
  const toWorld = (v) => apply(H, [v[0] * fx, v[1] * wy, v[2]]);
  const parts = spec.parts.map((p) => {
    const M = mul(rz(p.yaw || 0), mul(ry(p.pitch || 0), rx(p.roll || 0)));
    return { ...p, M, cw: p.c, mat: p.mat };
  });
  const dL = toLocal(D);
  const W = frame.w, Hh = frame.h;
  const N = W * Hh;
  const part = new Int16Array(N).fill(-1), step = new Int8Array(N), depth = new Float32Array(N).fill(1e9);
  const wake = new Uint8Array(N);
  const matAt = new Array(N);
  const sub = [];
  for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) sub.push([(sx + 0.5) / SS - 0.5, (sy + 0.5) / SS - 0.5]);
  for (let py = 0; py < Hh; py++) for (let px = 0; px < W; px++) {
    const counts = new Map();
    let wakeHits = 0;
    for (const [ox, oy] of sub) {
      const u = px + 0.5 + ox - frame.ax, v = py + 0.5 + oy - frame.ay;
      // point on the screen plane through the ground origin, then back along the view
      const P = [u, -v * U[1], -v * U[2]];
      const o = [P[0] - 200 * D[0], P[1] - 200 * D[1], P[2] - 200 * D[2]];
      let best = null;
      const oL = toLocal(o);
      parts.forEach((q, qi) => {
        const rel = [oL[0] - q.cw[0], oL[1] - q.cw[1], oL[2] - q.cw[2]];
        const lo = applyT(q.M, rel).map((x, k) => x / q.r[k]);
        const ld = applyT(q.M, dL).map((x, k) => x / q.r[k]);
        const a = dot(ld, ld), b = 2 * dot(lo, ld), c = dot(lo, lo) - 1;
        const disc = b * b - 4 * a * c;
        if (disc < 0) return;
        const t = (-b - Math.sqrt(disc)) / (2 * a);
        const hit = [oL[0] + t * dL[0], oL[1] + t * dL[1], oL[2] + t * dL[2]]; // animal-local
        if (spec.water && hit[2] < 0) return; // under the water line: hidden
        if (q.minZ !== undefined && hit[2] < q.minZ) return;
        if (!best || t < best.t) {
          const sp = lo.map((x, k) => x + t * ld[k]);
          const nl = apply(q.M, sp.map((x, k) => x / q.r[k]));
          const n = norm(apply(H, [nl[0] / fx, nl[1] / wy, nl[2]]));
          best = { t, qi, n, hit };
        }
      });
      if (spec.water && !best) {
        // the ray meets the water plane: wake ring and trail around the body
        const t0 = o[2] / -D[2];
        const g = [o[0] + t0 * D[0], o[1] + t0 * D[1]];
        const l = toLocal([g[0], g[1], 0]);
        if (spec.wake && spec.wake(l[0], l[1])) wakeHits++;
      }
      if (!best) continue;
      const q = parts[best.qi];
      const lit = Math.max(0, dot(best.n, LIGHT));
      let s = lit < 0.16 ? 0 : lit < 0.5 ? 1 : lit < 0.86 ? 2 : 3;
      s += q.step || 0;
      let mat = q.mat;
      if (q.pattern) mat = q.pattern(best.hit) || mat;
      const key = `${best.qi}|${mat}`;
      const e = counts.get(key) || { n: 0, steps: [0, 0, 0, 0, 0, 0], t: 1e9, qi: best.qi, mat, thin: q.thin };
      e.n++; e.steps[Math.max(0, Math.min(5, s))]++; e.t = Math.min(e.t, best.t);
      counts.set(key, e);
    }
    const i = py * W + px;
    let total = 0;
    for (const e of counts.values()) total += e.n;
    let pick = null;
    for (const e of counts.values()) {
      const need = e.thin ? 2 : 1;
      if (e.n < need) continue;
      if (!pick || e.n + (e.thin ? 3 : 0) > pick.n + (pick.thin ? 3 : 0) || (e.n === pick.n && e.t < pick.t)) pick = e;
    }
    const thinHere = pick && pick.thin;
    if (pick && (total * 2 >= SS * SS || thinHere)) {
      part[i] = pick.qi;
      let sBest = 0;
      for (let k = 1; k < 6; k++) if (pick.steps[k] > pick.steps[sBest]) sBest = k;
      step[i] = sBest;
      depth[i] = pick.t;
      matAt[i] = pick.mat;
    } else if (wakeHits * 2 >= SS * SS) wake[i] = 1;
  }
  // colours
  const img = new Img(W, Hh);
  const colourOf = (i) => {
    const r = mats[matAt[i]];
    if (!r) throw new Error(`no material ${matAt[i]}`);
    return r.c[Math.max(0, Math.min(r.c.length - 1, step[i]))];
  };
  // inner lines: where a nearer part overlaps a farther one, the farther pixel takes its darkest step
  const inner = new Uint8Array(N);
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (part[i] < 0) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= Hh) continue;
      const j = yy * W + xx;
      if (part[j] < 0 || part[j] === part[i]) continue;
      const gap = parts[part[i]].noLine || parts[part[j]].noLine ? 99 : spec.lineGap ?? 2.2;
      if (depth[i] - depth[j] > gap) inner[i] = 1;
    }
  }
  for (let i = 0; i < N; i++) {
    if (part[i] < 0) continue;
    const r = mats[matAt[i]];
    const c = inner[i] ? r.c[0] : colourOf(i);
    img.set(i % W, (i / W) | 0, ...c, 255);
  }
  // detail points (eyes, nostrils): drawn where they are not hidden behind another part
  for (const pt of spec.points || []) {
    const w = toWorld(pt.p);
    const u = w[0], v = -(w[1] * U[1] + w[2] * U[2]);
    const x = Math.floor(u + frame.ax), y = Math.floor(v + frame.ay);
    if (x < 0 || y < 0 || x >= W || y >= Hh) continue;
    const i = y * W + x;
    const t = dot([w[0], w[1], w[2]], D) + 200; // depth of the point along the view
    if (part[i] < 0) continue;
    if (t > depth[i] + (pt.tol ?? 1.6)) continue;
    const r = mats[pt.mat];
    img.set(x, y, ...r.c[Math.min(r.c.length - 1, pt.step ?? 0)], 255);
  }
  // outline: one pixel outside the silhouette, in the outline colour of the material it borders
  const add = [];
  for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (part[i] >= 0) continue;
    let ol = null;
    for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= Hh) continue;
      const j = yy * W + xx;
      if (part[j] >= 0) { ol = mats[matAt[j]].ol; if (!parts[part[j]].thin) break; }
    }
    if (ol) add.push([x, y, ol]);
  }
  for (const [x, y, ol] of add) img.set(x, y, ...ol, 255);
  // wake on the water, outside the outline
  if (spec.water) {
    const wr = mats.wake;
    for (let i = 0; i < N; i++) if (wake[i] && img.data[i * 4 + 3] === 0) img.set(i % W, (i / W) | 0, ...wr.c[(i % W + ((i / W) | 0)) % 3 === 0 ? 0 : 1], 255);
  }
  return img;

}

// Soft ground shadow for one direction: an ellipse on the ground under the animal, in the
// villager shadow's colour (40, 24, 32) at the same alpha (152).
export function renderShadow(shadow, dir, frame, frontScale = [0.8, 1.3]) {
  const H = rz(HEADING[dir]);
  const [fx, wy] = dir === 'n' || dir === 's' ? frontScale : [1, 1];
  const img = new Img(frame.w, frame.h);
  for (let py = 0; py < frame.h; py++) for (let px = 0; px < frame.w; px++) {
    const u = px + 0.5 - frame.ax, v = py + 0.5 - frame.ay;
    // ground point seen at this pixel: v = -y * U[1]
    const g = [u, -v / U[1], 0];
    const l0 = applyT(H, g), l = [l0[0] / fx, l0[1] / wy];
    if (((l[0] - shadow.cx) / shadow.rx) ** 2 + (l[1] / shadow.ry) ** 2 <= 1) img.set(px, py, 40, 24, 32, 152);
  }
  return img;
}
