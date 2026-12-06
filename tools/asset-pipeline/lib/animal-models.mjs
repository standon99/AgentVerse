// Project-made animal models for lib/animal-render.mjs. Units are pixels; x points forward,
// y to the animal's left, z up, the ground at z = 0. Every colour is a Liberated Palette (LPC)
// colour. Each model returns the parts for one pose: anim = walk (4 frames), idle (2),
// graze (1), and for the duck also swim (2) and dabble (1).
import { ramp, pivot } from './animal-render.mjs';

// ---------- shared ramps (outline, then dark to light) ----------
const R = {
  white: ramp('#52414b', '#958080', '#c4b59f', '#e3e7d3', '#ffffff'),
  cream: ramp('#52414b', '#ad988e', '#c4b59f', '#d8d4c0', '#ebede9'),
  brownHen: ramp('#2e1f1c', '#6b3c2e', '#965b38', '#c07a4b', '#e4a47c'),
  comb: ramp('#3e111a', '#6a1d16', '#c7341b', '#e95a4d', '#e95a4d'),
  beak: ramp('#4b2a10', '#a16018', '#d19428', '#f3c35f', '#f4e48d'),
  bill: ramp('#4b2a10', '#c3511a', '#e56010', '#ff8a00', '#f8bc76'),
  billGreen: ramp('#2b2511', '#8b7949', '#bfa63f', '#c7c65a', '#d0da91'),
  eye: ramp('#1a1213', '#1a1213', '#1a1213'),
  ginger: ramp('#2e1f1c', '#794117', '#a16018', '#d19428', '#f3c35f'),
  gingerStripe: ramp('#2e1f1c', '#603429', '#794117', '#a16018', '#d19428'),
  black: ramp('#1a1213', '#251f25', '#382b33', '#52414b', '#6f6464'),
  blackStripe: ramp('#1a1213', '#1a1213', '#251f25', '#382b33', '#52414b'),
  grey: ramp('#251f25', '#484152', '#595e70', '#818e97', '#a8b3b8'),
  greyStripe: ramp('#251f25', '#382b33', '#484152', '#595e70', '#6a7587'),
  pink: ramp('#5e3349', '#a1626b', '#d9ada9', '#f78f8a', '#f9d5ba'),
  noseDark: ramp('#1a1213', '#251f25', '#382b33', '#52414b'),
  dogBrown: ramp('#2e1f1c', '#603429', '#7f4c31', '#ae6b3f', '#d38b59'),
  dogEar: ramp('#2e1f1c', '#442725', '#603429', '#7f4c31', '#ae6b3f'),
  golden: ramp('#3e361d', '#946b44', '#bf9d5b', '#ccaf64', '#eecc8c'),
  goldenEar: ramp('#3e361d', '#75502d', '#946b44', '#bf9d5b', '#ccaf64'),
  wool: ramp('#52414b', '#ad988e', '#c4b59f', '#d8d4c0', '#ebede9'),
  woolDark: ramp('#1a1213', '#382b33', '#52414b', '#6f6464', '#867e7f'),
  faceBlack: ramp('#1a1213', '#1a1213', '#251f25', '#382b33', '#52414b'),
  faceTan: ramp('#2e1f1c', '#75502d', '#946b44', '#bf9d5b', '#ccaf64'),
  cowWhite: ramp('#52414b', '#958080', '#c4b59f', '#e3e7d3', '#ffffff'),
  cowBlack: ramp('#1a1213', '#1a1213', '#251f25', '#382b33', '#52414b'),
  cowBrown: ramp('#2e1f1c', '#603429', '#7f4c31', '#ae6b3f', '#c07a4b'),
  horn: ramp('#5b4f55', '#ad988e', '#d8d4c0', '#ebede9'),
  hoof: ramp('#1a1213', '#251f25', '#382b33', '#52414b'),
  mallardHead: ramp('#0d1d15', '#1c4525', '#25562e', '#3b7330', '#468232'),
  mallardBody: ramp('#382b33', '#6f6464', '#958080', '#ad988e', '#c4b59f'),
  mallardBreast: ramp('#2e1f1c', '#5e3349', '#6b3c2e', '#965b38', '#ae6b3f'),
  duckBrown: ramp('#2e1f1c', '#603429', '#7f4c31', '#a2794b', '#ad844f'),
  wake: ramp('#73bed3', '#a4dddb', '#e0f2f3', '#e0f2f3'),
};
export const ANIMAL_RAMPS = R;

const legPart = (x, y, hipZ, len, r, swing, mat, extra = {}) => {
  // a leg hanging from the hip, swung forward by `swing` radians
  const c = pivot([x, y, hipZ - len / 2], [x, y, hipZ], -swing);
  return { c, r: [r, r, len / 2 + 0.3], pitch: -swing, mat, thin: true, ...extra };
};
const footAt = (x, y, hipZ, len, swing) => pivot([x, y, hipZ - len], [x, y, hipZ], -swing);
const W4 = [1, 0, -1, 0]; // contact, pass, contact, pass
const BOB = [0, 0.6, 0, 0.6];

// Quadruped legs for frame i of the walk (diagonal pairs move together).
function quadLegs({ fx, bx, y, hipZ, len, r, amp, mat, i, anim, lowMat, sitting }) {
  const out = [];
  const walk = anim === 'walk';
  const legs = [[fx, y, 1], [fx, -y, -1], [bx, y, -1], [bx, -y, 1]]; // FL with BR, FR with BL
  for (const [x, yy, pair] of legs) {
    const swing = walk ? amp * W4[i] * pair : 0;
    const lifted = walk && ((i === 1 && pair === -1) || (i === 3 && pair === 1));
    const l = len - (lifted ? Math.min(1.4, len * 0.18) : 0);
    const far = yy > 0 ? 0 : 0; // which side is far depends on direction: handled by depth lines
    out.push(legPart(x, yy, hipZ, l, r, swing, mat, { step: far }));
    if (lowMat) {
      const f = footAt(x, yy, hipZ, l, swing);
      out.push({ c: [f[0], f[1], f[2] + Math.max(0.8, len * 0.12)], r: [r * 1.05, r * 1.05, Math.max(0.9, len * 0.14)], mat: lowMat, thin: true, noLine: true });
    }
  }
  void sitting;
  return out;
}

// ---------- chicken ----------
function chicken(anim, i) {
  const bob = anim === 'walk' ? BOB[i] : 0;
  const parts = [], points = [];
  let headF = anim === 'walk' ? [1, -0.2, 1, -0.2][i] : 0;
  let bodyPitch = 0.15, tailPitch = -0.55, headYaw = 0;
  if (anim === 'idle' && i === 1) { headYaw = 0.45; tailPitch = -0.7; }
  const z = 6.2 + bob;
  if (anim === 'graze') {
    bodyPitch = 0.55;
    parts.push({ c: [0.4, 0, z - 0.6], r: [4.6, 3.4, 3.6], pitch: bodyPitch, mat: 'body' });
    parts.push({ c: [-3.6, 0, z + 4.4], r: [1.6, 1.3, 3], pitch: -0.1, mat: 'body' });
    for (const s of [1, -1]) parts.push({ c: [0, s * 3.0, z - 0.2], r: [3.4, 0.9, 2.3], pitch: bodyPitch, mat: 'body' });
    const h = [5.6, 0, 3.6];
    parts.push({ c: h, r: [2.1, 1.9, 2.2], mat: 'body' });
    parts.push({ c: [h[0] - 0.9, 0, h[2] + 2.0], r: [1.7, 0.55, 1.1], pitch: 0.9, mat: 'comb', thin: true });
    parts.push({ c: [h[0] + 1.3, 0, h[2] - 2.0], r: [0.55, 0.6, 1.3], pitch: 0.3, mat: 'beak', thin: true });
    for (const s of [1, -1]) points.push({ p: [h[0] + 1.2, s * 1.4, h[2] + 0.3], mat: 'eye' });
  } else {
    parts.push({ c: [0, 0, z], r: [4.6, 3.4, 3.6], pitch: bodyPitch, mat: 'body' });
    parts.push({ c: [-4.2, 0, z + 2.6], r: [1.6, 1.3, 3], pitch: tailPitch, mat: 'body' });
    for (const s of [1, -1]) parts.push({ c: [-0.3, s * 3.0, z + 0.4], r: [3.4, 0.9, 2.3], pitch: 0.15, mat: 'body' });
    const h = [3.3 + headF, 0, 10.6 + bob];
    const rot = (p) => pivot(p, h, 0, headYaw);
    parts.push({ c: h, r: [2.1, 1.9, 2.2], mat: 'body' });
    parts.push({ c: rot([h[0] - 0.3, 0, h[2] + 2.3]), r: [1.7, 0.55, 1.1], yaw: headYaw, mat: 'comb', thin: true });
    parts.push({ c: rot([h[0] + 2.3, 0, h[2] - 0.3]), r: [1.3, 0.6, 0.55], pitch: 0.3, yaw: headYaw, mat: 'beak', thin: true });
    parts.push({ c: rot([h[0] + 1.6, 0, h[2] - 2.0]), r: [0.6, 0.5, 0.9], mat: 'comb', thin: true });
    for (const s of [1, -1]) points.push({ p: rot([h[0] + 1.25, s * 1.4, h[2] + 0.5]), mat: 'eye' });
  }
  // legs and feet
  for (const s of [1, -1]) {
    const sw = anim === 'walk' ? 0.55 * W4[i] * s : 0;
    const lift = anim === 'walk' && ((i === 1 && s < 0) || (i === 3 && s > 0)) ? 0.8 : 0;
    const len = 3.4 - lift;
    parts.push(legPart(0.2, s * 1.3, 3.4, len, 0.45, sw, 'leg'));
    const f = footAt(0.2, s * 1.3, 3.4, len, sw);
    parts.push({ c: [f[0] + 0.8, f[1], f[2] + 0.35], r: [1.4, 0.6, 0.35], mat: 'leg', thin: true, noLine: true });
  }
  return { parts, points, lineGap: 1.8 };
}

// ---------- duck ----------
function duck(anim, i) {
  const parts = [], points = [];
  const swim = anim === 'swim' || anim === 'dabble';
  const bob = anim === 'walk' ? BOB[i] : anim === 'swim' ? [0, 0.4][i] : 0;
  const waddle = anim === 'walk' ? [0.12, 0, -0.12, 0][i] : 0; // roll side to side
  const base = anim === 'dabble' ? -1.6 : swim ? -3.0 : 0;
  const z = 5.6 + bob + base;
  let bodyPitch = -0.05;
  if (anim === 'dabble') bodyPitch = 1.15;
  parts.push({ c: [0, 0, z], r: [5.3, 3.5, 3.0], pitch: bodyPitch, roll: waddle, mat: 'body' });
  parts.push({ c: pivot([3.0, 0, z - 0.3], [0, 0, z], bodyPitch), r: [2.6, 3.1, 2.7], pitch: bodyPitch, mat: 'breast' });
  parts.push({ c: pivot([-5.0, 0, z + 1.0], [0, 0, z], bodyPitch), r: [1.9, 1.7, 1.2], pitch: bodyPitch - 0.4, mat: 'body' });
  for (const s of [1, -1]) parts.push({ c: pivot([-1, s * 3.0, z + 0.6], [0, 0, z], bodyPitch), r: [3.6, 0.9, 1.8], pitch: bodyPitch + 0.05, roll: waddle, mat: 'wing' });
  if (anim === 'dabble') {
    // head under water, tail up: a pointed tail and two orange feet kicking above the water
    parts.push({ c: pivot([-6.4, 0, z + 1.2], [0, 0, z], bodyPitch), r: [2.4, 1.2, 0.9], pitch: bodyPitch - 0.5, mat: 'body' });
    for (const s of [1, -1]) parts.push({ c: pivot([-2.6, s * 1.6, z - 3.4], [0, 0, z], bodyPitch), r: [1.3, 0.7, 0.5], pitch: bodyPitch + 1.2, mat: 'foot', thin: true });
  } else if (anim === 'graze') {
    // preening: head turned back, bill tucked into the wing
    const h = [-0.6, 2.0, z + 3.4];
    parts.push({ c: [2.4, 0.6, z + 2.6], r: [1.5, 1.5, 2.0], mat: 'neck' });
    parts.push({ c: h, r: [2.1, 1.8, 1.9], mat: 'head' });
    parts.push({ c: [-2.4, 2.6, z + 2.2], r: [1.6, 0.9, 0.5], yaw: 2.6, pitch: 0.5, mat: 'bill', thin: true });
    points.push({ p: [-0.2, 3.6, z + 4.1], mat: 'eye' });
  } else {
    const hf = anim === 'walk' ? [0.6, 0, 0.6, 0][i] : 0;
    const yaw = anim === 'idle' && i === 1 ? -0.5 : 0;
    parts.push({ c: [3.7 + hf * 0.5, 0, z + 2.9], r: [1.5, 1.5, 2.4], mat: 'neck' });
    const h = [4.4 + hf, 0, z + 5.6];
    const rot = (p) => pivot(p, h, 0, yaw);
    parts.push({ c: h, r: [2.2, 1.9, 1.9], mat: 'head' });
    parts.push({ c: rot([h[0] + 2.2, 0, h[2] - 0.6]), r: [1.7, 1.0, 0.5], yaw, pitch: 0.15, mat: 'bill', thin: true });
    for (const s of [1, -1]) points.push({ p: rot([h[0] + 1.1, s * 1.55, h[2] + 0.5]), mat: 'eye' });
  }
  if (!swim) for (const s of [1, -1]) {
    const sw = anim === 'walk' ? 0.5 * W4[i] * s : 0;
    const lift = anim === 'walk' && ((i === 1 && s < 0) || (i === 3 && s > 0)) ? 0.7 : 0;
    const len = 2.8 - lift;
    parts.push(legPart(0.6, s * 1.5, 2.9, len, 0.55, sw, 'foot'));
    const f = footAt(0.6, s * 1.5, 2.9, len, sw);
    parts.push({ c: [f[0] + 0.9, f[1], f[2] + 0.35], r: [1.6, 1.0, 0.35], mat: 'foot', thin: true, noLine: true });
  }
  const spec = { parts, points, lineGap: 1.8 };
  if (swim) {
    spec.water = true;
    const ph = anim === 'swim' ? i : 0;
    spec.wake = (x, y) => {
      const ring = (x / 6.6) ** 2 + (y / 4.4) ** 2 <= 1;
      if (ring) return true;
      if (anim !== 'swim') return (x / 7.4) ** 2 + (y / 5.0) ** 2 <= 1 && (x / 6.6) ** 2 + (y / 4.4) ** 2 > 1.25 && ((Math.round(x) + Math.round(y)) % 2 === 0);
      // a V of broken lines trailing behind
      const b = -x - 5.5;
      if (b < 0 || b > 9) return false;
      const off = Math.abs(Math.abs(y) - (3.6 + b * 0.45));
      return off < 0.55 && ((Math.floor(b + ph * 1.5) % 3) !== 2);
    };
  }
  return spec;
}

// ---------- cat ----------
function cat(anim, i, opts = {}) {
  const parts = [], points = [];
  const bob = anim === 'walk' ? BOB[i] * 0.7 : 0;
  const stripe = opts.tabby ? (p) => (Math.sin(p[0] * 1.5 + p[2] * 0.6) > 0.55 ? 'stripe' : null) : null;
  if (anim === 'graze') {
    // sitting upright, tail wrapped round the paws
    parts.push({ c: [-1.6, 0, 4.4], r: [3.6, 2.8, 3.4], pitch: -0.6, mat: 'body', pattern: stripe });
    parts.push({ c: [0.9, 0, 7.6], r: [2.4, 2.5, 3.4], pitch: -0.25, mat: 'body', pattern: stripe });
    for (const s of [1, -1]) parts.push({ c: [-1.8, s * 2.2, 2.3], r: [3.0, 1.0, 2.2], mat: 'body', pattern: stripe });
    for (const s of [1, -1]) parts.push({ c: [2.0, s * 1.1, 2.6], r: [0.85, 0.85, 2.7], mat: 'body', thin: true });
    const h = [1.9, 0, 12.4];
    parts.push({ c: h, r: [2.9, 2.7, 2.5], mat: 'body', pattern: stripe });
    parts.push({ c: [h[0] + 2.2, 0, h[2] - 1.0], r: [1.2, 1.5, 1.0], mat: 'muzzle' });
    for (const s of [1, -1]) parts.push({ c: [h[0] - 0.4, s * 1.7, h[2] + 2.5], r: [0.9, 0.8, 1.5], roll: -s * 0.3, mat: 'body' });
    parts.push({ c: [0.6, 2.4, 0.8], r: [3.6, 0.9, 0.8], yaw: 0.35, mat: 'body', pattern: stripe });
    parts.push({ c: [3.4, 1.6, 0.9], r: [0.9, 0.9, 0.8], mat: 'body' });
    for (const s of [1, -1]) points.push({ p: [h[0] + 2.4, s * 1.15, h[2] + 0.5], mat: 'eye' });
    points.push({ p: [h[0] + 3.3, 0, h[2] - 0.6], mat: 'nose', step: 1 });
    return { parts, points, lineGap: 1.8 };
  }
  const z = 6.0 + bob;
  parts.push({ c: [-0.6, 0, z], r: [6.0, 2.6, 2.6], mat: 'body', pattern: stripe });
  parts.push({ c: [3.8, 0, z + 0.6], r: [2.8, 2.7, 2.9], mat: 'body', pattern: stripe });
  const tailYaw = anim === 'idle' ? [0, 0.6][i] : anim === 'walk' ? [0.15, 0, -0.15, 0][i] : 0;
  const t0 = [-6.0, 0, z + 0.8];
  const seg = (p, r, pitch) => parts.push({ c: pivot(p, t0, 0, tailYaw), r, pitch, yaw: tailYaw, mat: 'body', thin: true, pattern: stripe });
  seg([-7.4, 0, z + 1.6], [1.8, 0.85, 0.85], -0.5);
  seg([-8.7, 0, z + 3.6], [0.85, 0.85, 1.8], -0.3);
  seg([-8.6, 0, z + 6.0], [0.85, 0.85, 1.3], 0.4);
  const h = [7.4, 0, 10.0 + bob];
  const blink = anim === 'idle' && i === 1;
  parts.push({ c: h, r: [2.9, 2.7, 2.5], mat: 'body', pattern: stripe });
  parts.push({ c: [h[0] + 2.2, 0, h[2] - 1.0], r: [1.2, 1.5, 1.0], mat: 'muzzle' });
  for (const s of [1, -1]) parts.push({ c: [h[0] - 0.4, s * 1.7, h[2] + 2.5], r: [0.9, 0.8, 1.5], roll: -s * 0.3, mat: 'body' });
  if (!blink) for (const s of [1, -1]) points.push({ p: [h[0] + 2.4, s * 1.15, h[2] + 0.5], mat: 'eye' });
  points.push({ p: [h[0] + 3.3, 0, h[2] - 0.6], mat: 'nose', step: 1 });
  parts.push(...quadLegs({ fx: 3.9, bx: -4.6, y: 1.4, hipZ: 5.2, len: 5.2, r: 0.85, amp: 0.5, mat: 'body', i, anim, lowMat: opts.socks ? 'muzzle' : null }));
  return { parts, points, lineGap: 1.8 };
}

// ---------- dog ----------
function dog(anim, i, opts = {}) {
  const parts = [], points = [];
  const bob = anim === 'walk' ? BOB[i] : 0;
  const chestPat = opts.whiteChest ? (p) => (p[0] > 3.8 && p[2] < 10.5 ? 'muzzle' : null) : null;
  const sniff = anim === 'graze';
  const z = 8.8 + bob;
  parts.push({ c: [-0.6, 0, z], r: [6.6, 3.1, 3.3], pitch: sniff ? 0.12 : 0, mat: 'body' });
  parts.push({ c: [4.4, 0, z + (sniff ? 0 : 0.7)], r: [3.3, 3.1, 3.8], mat: 'body', pattern: chestPat });
  const wag = anim === 'idle' ? [0.5, -0.5][i] : anim === 'walk' ? [0.3, 0, -0.3, 0][i] : 0.4;
  const t0 = [-6.6, 0, z + 1.2];
  parts.push({ c: pivot([-8.6, 0, z + 3.0], t0, 0, wag), r: [2.6, 0.95, 0.95], pitch: -0.8, yaw: wag, mat: 'body', thin: true });
  let h, neck;
  if (sniff) { neck = [7.6, 0, z - 0.6]; h = [9.8, 0, 6.4]; } else { neck = [7.0, 0, z + 3.6]; h = [8.4, 0, 14.6 + bob]; }
  const tilt = anim === 'idle' && i === 1 ? 0.25 : 0;
  parts.push({ c: neck, r: [2.2, 2.3, 2.8], pitch: sniff ? 0.9 : -0.5, mat: 'body', pattern: chestPat });
  const hp = (p) => pivot(p, h, sniff ? 0.7 : 0, tilt);
  parts.push({ c: h, r: [3.0, 2.8, 2.7], mat: 'body', pattern: opts.blaze ? (p) => (Math.abs(p[1]) < 0.9 && p[2] > h[2] + 0.4 ? 'muzzle' : null) : null });
  parts.push({ c: hp([h[0] + 2.7, 0, h[2] - 1.0]), r: [2.0, 1.6, 1.4], pitch: sniff ? 0.7 : 0, yaw: tilt, mat: 'muzzle' });
  for (const s of [1, -1]) parts.push({ c: hp([h[0] - 0.4, s * 2.7, h[2] - 0.4]), r: [1.2, 0.7, 2.3], roll: s * 0.35, yaw: tilt, mat: 'ear' });
  for (const s of [1, -1]) points.push({ p: hp([h[0] + 2.0, s * 1.3, h[2] + 0.7]), mat: 'eye' });
  points.push({ p: hp([h[0] + 4.7, 0, h[2] - 0.6]), mat: 'nose', tol: 2.5 });
  points.push({ p: hp([h[0] + 4.6, 0, h[2] - 0.4]), mat: 'nose', tol: 2.5 });
  parts.push(...quadLegs({ fx: 4.6, bx: -4.9, y: 1.7, hipZ: 7.0, len: 7.0, r: 1.1, amp: 0.45, mat: 'body', i, anim, lowMat: opts.socks ? 'muzzle' : null }));
  return { parts, points, lineGap: 2.0 };
}

// ---------- sheep ----------
const WOOL_BLOBS = (() => {
  const out = [];
  for (let k = 0; k < 26; k++) {
    const a = (k * 2.399963) % (2 * Math.PI); // golden-angle spiral over the upper body
    const t = (k + 0.5) / 26;
    const lat = Math.asin(t * 1.6 - 0.6);
    out.push([Math.cos(lat) * Math.cos(a), Math.cos(lat) * Math.sin(a), Math.sin(lat)]);
  }
  return out;
})();
function sheep(anim, i) {
  const parts = [], points = [];
  const bob = anim === 'walk' ? BOB[i] : 0;
  const z = 12.6 + bob;
  const B = [9.6, 6.2, 6.0];
  parts.push({ c: [0, 0, z], r: B, mat: 'wool' });
  for (const [x, y, zz] of WOOL_BLOBS) parts.push({ c: [x * (B[0] - 2.2), y * (B[1] - 2.0), z + zz * (B[2] - 2.0)], r: [3.3, 3.0, 3.0], mat: 'wool' });
  parts.push({ c: [-9.8, 0, z + 1.2], r: [1.8, 1.8, 2.2], mat: 'wool' });
  const graze = anim === 'graze';
  const chew = anim === 'idle' && i === 1;
  const h = graze ? [12.4, 0, 5.2] : [10.8, 0, 15.2 + bob - (chew ? 0.4 : 0)];
  const pitch = graze ? 1.25 : 0.55;
  if (graze) parts.push({ c: [9.2, 0, 10.0], r: [3.4, 3.4, 3.6], mat: 'wool' });
  parts.push({ c: h, r: [2.6, 2.4, 3.5], pitch, mat: 'face' });
  parts.push({ c: pivot([h[0] - 1.1, 0, h[2] + 3.0], h, pitch - 0.55), r: [2.5, 2.6, 1.9], mat: 'wool' });
  const ear = chew ? 0.5 : 0;
  for (const s of [1, -1]) parts.push({ c: pivot([h[0] - 0.8, s * 3.3, h[2] + 1.6], h, pitch - 0.55), r: [1.8, 0.85, 0.75], roll: s * (0.25 + ear), mat: 'face' });
  for (const s of [1, -1]) points.push({ p: pivot([h[0] + 1.2, s * 1.6, h[2] + 1.6], h, pitch - 0.55), mat: 'eye', step: 0, tol: 2.0 });
  parts.push(...quadLegs({ fx: 6.0, bx: -6.0, y: 3.0, hipZ: 7.6, len: 7.6, r: 1.15, amp: 0.4, mat: 'face', i, anim }));
  return { parts, points, lineGap: 1.5 };
}

// ---------- cow ----------
const COW_PATCHES = [[-7, 7, 22, 6.5], [6, 8, 18, 5], [-12, -8, 24, 6], [3, -8, 23, 6.5], [-15, 2, 29, 4.5], [12, -3, 28, 4.5], [-2, 2, 30, 5], [16, 5, 24, 4], [-18, -4, 18, 4]];
function cow(anim, i, opts = {}) {
  const parts = [], points = [];
  const bob = anim === 'walk' ? BOB[i] : 0;
  const pat = opts.patches ? (p) => (COW_PATCHES.some(([x, y, z, r]) => (p[0] - x) ** 2 + (p[1] - y) ** 2 + ((p[2] - z) * 1.3) ** 2 < r * r) ? 'patch' : null) : null;
  const z = 20 + bob;
  parts.push({ c: [0, 0, z], r: [15, 8, 8.6], mat: 'body', pattern: pat });
  parts.push({ c: [-10.5, 0, z + 0.8], r: [7.2, 8.2, 9.4], mat: 'body', pattern: pat });
  parts.push({ c: [10.5, 0, z + 0.4], r: [7.0, 8.0, 9.4], mat: 'body', pattern: pat });
  parts.push({ c: [-5, 0, z - 9.4], r: [3.4, 3.0, 2.2], mat: 'muzzle' }); // udder
  const swish = anim === 'idle' ? [0.15, -0.35][i] : anim === 'walk' ? [0.1, 0, -0.1, 0][i] : 0.2;
  const t0 = [-17.4, 0, z + 5];
  parts.push({ c: pivot([-17.8, 0, z - 3], t0, 0, swish), r: [0.75, 0.75, 8], pitch: -0.08, yaw: swish, mat: 'body', thin: true });
  parts.push({ c: pivot([-18.4, 0, z - 11.6], t0, 0, swish), r: [1.4, 1.4, 2.0], mat: 'hoof', thin: true });
  const graze = anim === 'graze';
  const chew = anim === 'idle' && i === 1;
  const neck = graze ? [17.5, 0, z - 2] : [17.0, 0, z + 3.6];
  parts.push({ c: neck, r: [5.2, 5.0, 6.0], pitch: graze ? 0.9 : 0.35, mat: 'body', pattern: pat });
  const h = graze ? [22.0, 0, 8.5] : [22.4, 0, z + 6.0 - (chew ? 0.5 : 0)];
  const hp = graze ? 1.2 : -0.25;
  const P = (p) => pivot(p, h, hp + 0.25);
  parts.push({ c: h, r: [3.6, 4.0, 6.0], pitch: hp, mat: 'head', pattern: (p) => (Math.abs(p[1]) < 1.6 && Math.hypot(p[0] - h[0], p[2] - h[2]) < 4.6 ? 'blaze' : null) });
  parts.push({ c: P([h[0] + 1.6, 0, h[2] - 5.6]), r: [3.2, 3.8, 2.6], pitch: hp, mat: 'muzzle' });
  for (const s of [1, -1]) {
    parts.push({ c: P([h[0] - 1.0, s * 4.6, h[2] + 4.6]), r: [0.8, 2.0, 0.8], roll: -s * 0.5, mat: 'horn', thin: true });
    parts.push({ c: P([h[0] - 1.2, s * 5.2, h[2] + 2.0 + (chew ? 0.5 : 0)]), r: [1.2, 2.6, 1.1], roll: s * 0.2, mat: 'head' });
    points.push({ p: P([h[0] + 2.6, s * 2.6, h[2] + 1.6]), mat: 'eye', tol: 2.2 });
    points.push({ p: P([h[0] + 4.2, s * 1.4, h[2] - 6.0]), mat: 'nose', step: 0, tol: 2.6 });
  }
  parts.push(...quadLegs({ fx: 11.5, bx: -11.5, y: 4.4, hipZ: 13.4, len: 13.4, r: 2.0, amp: 0.3, mat: 'leg', i, anim, lowMat: 'hoof' }));
  return { parts, points, lineGap: 2.6 };
}

// ---------- the animals: frame size, anchor, model, variants, shadow ----------
const anims = (extra = {}) => ({
  walk: { frames: 4, frameMs: 150, loop: true },
  idle: { frames: 2, frameMs: 650, loop: true },
  graze: { frames: 1, frameMs: 1000, loop: false },
  ...extra,
});
export const ANIMALS = {
  chicken: {
    name: 'Chicken', frontScale: [0.9, 1.15], frame: { w: 24, h: 24, ax: 12, ay: 21 }, model: chicken, shadow: { cx: 0.2, rx: 5.2, ry: 3.6 },
    animations: anims({ walk: { frames: 4, frameMs: 110, loop: true } }),
    graze: 'pecking the ground (play graze and idle frame 0 alternately, about 220 ms each, to peck)',
    variants: {
      white: { body: R.white, comb: R.comb, beak: R.beak, leg: R.beak, eye: R.eye },
      brown: { body: R.brownHen, comb: R.comb, beak: R.beak, leg: R.beak, eye: R.eye },
    },
  },
  duck: {
    name: 'Duck', frontScale: [0.85, 1.2], frame: { w: 24, h: 24, ax: 12, ay: 20 }, model: duck, shadow: { cx: 0.5, rx: 5.6, ry: 3.6 },
    animations: anims({ swim: { frames: 2, frameMs: 400, loop: true }, dabble: { frames: 1, frameMs: 1200, loop: false } }),
    graze: 'preening: head turned back into the wing',
    variants: {
      white: { body: R.white, breast: R.white, wing: R.cream, neck: R.white, head: R.white, bill: R.bill, foot: R.bill, eye: R.eye, wake: R.wake },
      mallard: { body: R.mallardBody, breast: R.mallardBreast, wing: R.duckBrown, neck: R.white, head: R.mallardHead, bill: R.billGreen, foot: R.bill, eye: R.eye, wake: R.wake },
    },
  },
  cat: {
    name: 'Cat', frontScale: [0.72, 1.45], frame: { w: 32, h: 28, ax: 16, ay: 24 }, model: cat, shadow: { cx: 0.5, rx: 8.5, ry: 3.6 },
    animations: anims(),
    graze: 'sitting upright with the tail wrapped round the paws',
    variants: {
      ginger: { opts: { tabby: true }, body: R.ginger, stripe: R.gingerStripe, muzzle: R.cream, nose: R.pink, eye: R.eye },
      black: { opts: { socks: true }, body: R.black, stripe: R.blackStripe, muzzle: R.cream, nose: R.pink, eye: R.eye },
      grey: { opts: { tabby: true }, body: R.grey, stripe: R.greyStripe, muzzle: R.cream, nose: R.pink, eye: R.eye },
    },
  },
  dog: {
    name: 'Dog', frontScale: [0.72, 1.35], frame: { w: 32, h: 32, ax: 16, ay: 28 }, model: dog, shadow: { cx: 0, rx: 9.5, ry: 4.2 },
    animations: anims(),
    graze: 'nose to the ground, sniffing, tail up',
    variants: {
      brown: { opts: { whiteChest: false }, body: R.dogBrown, muzzle: R.golden, ear: R.dogEar, nose: R.noseDark, eye: R.eye },
      collie: { opts: { whiteChest: true, socks: true, blaze: true }, body: R.black, muzzle: R.white, ear: R.black, nose: R.noseDark, eye: R.eye },
      golden: { opts: {}, body: R.golden, muzzle: R.cream, ear: R.goldenEar, nose: R.noseDark, eye: R.eye },
    },
  },
  sheep: {
    name: 'Sheep', frontScale: [0.8, 1.15], frame: { w: 40, h: 36, ax: 20, ay: 32 }, model: sheep, shadow: { cx: 0.5, rx: 12.5, ry: 6.5 },
    animations: anims({ walk: { frames: 4, frameMs: 170, loop: true } }),
    graze: 'head down, grazing',
    variants: {
      cream: { wool: R.wool, face: R.faceBlack, eye: R.eye },
      dark: { wool: R.woolDark, face: R.faceTan, eye: R.eye },
    },
  },
  cow: {
    name: 'Cow', frontScale: [0.68, 1.25], frame: { w: 64, h: 52, ax: 32, ay: 47 }, model: cow, shadow: { cx: 1, rx: 22, ry: 8.5 },
    animations: anims({ walk: { frames: 4, frameMs: 200, loop: true } }),
    graze: 'head down, grazing',
    variants: {
      holstein: { opts: { patches: true }, blaze: R.cowWhite, body: R.cowWhite, patch: R.cowBlack, head: R.cowBlack, leg: R.cowWhite, muzzle: R.pink, horn: R.horn, hoof: R.hoof, nose: R.noseDark, eye: R.eye },
      brown: { opts: {}, blaze: R.cowWhite, body: R.cowBrown, patch: R.cowBrown, head: R.cowBrown, leg: R.cowBrown, muzzle: R.pink, horn: R.horn, hoof: R.hoof, nose: R.noseDark, eye: R.eye },
    },
  },
};
