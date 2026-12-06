// Reference logic for animals and animated props. Plain JavaScript, no dependencies, meant to
// be ported.
//
// manifest.animals[id]:
//   { frameSize: [w, h], anchor: [ax, ay], sortY, directions: ['n','w','s','e'], columns,
//     animations: { walk: { columns: [0,1,2,3], frameMs, loop }, idle: {...}, graze: {...}, ... },
//     variants: { name: { file, ramps } }, defaultVariant, shadow: { file, frameSize, anchor, rows } }
// One sheet per colour variant: row = direction index, column = animations[a].columns[frame].

// The frame to draw for an animal at time `ms` since its animation started.
// Returns { file, sx, sy, w, h, frame } (source rectangle in the variant's sheet).
// A looping animation wraps; a one-shot animation holds its last frame.
export function animalFrame(animal, animation, direction, ms, variant) {
  const anim = animal.animations[animation];
  if (!anim) throw new Error(`no animation ${animation}`);
  const row = animal.directions.indexOf(direction);
  if (row < 0) throw new Error(`unknown direction ${direction}`);
  const v = animal.variants[variant ?? animal.defaultVariant];
  if (!v) throw new Error(`no variant ${variant}`);
  const n = anim.columns.length;
  const step = Math.floor(Math.max(0, ms) / anim.frameMs);
  const frame = anim.loop ? step % n : Math.min(n - 1, step);
  const [w, h] = animal.frameSize;
  return { file: v.file, sx: anim.columns[frame] * w, sy: row * h, w, h, frame };
}

// Where to draw an animal standing at pixel (x, y) on the ground (its feet), and its depth key.
// Animals move smoothly between tiles, so this takes the ground point, not a tile.
export function animalPlacement(animal, x, y) {
  const [ax, ay] = animal.anchor;
  return { left: Math.round(x - ax), top: Math.round(y - ay), sortKey: y };
}

// The shadow frame for a direction (same frame size and anchor as the animal): draw it before the
// depth-sorted pass, at the same left/top as the animal. Swimming animals have no shadow.
export function animalShadow(animal, direction) {
  const row = animal.shadow.rows.indexOf(direction);
  const [w, h] = animal.shadow.frameSize;
  return { file: animal.shadow.file, sx: 0, sy: row * h, w, h };
}

// Pick a colour variant for an animal deterministically from its id (stable across frames).
export function pickVariant(animal, id, allowed) {
  const names = allowed && allowed.length ? allowed : Object.keys(animal.variants);
  let h = 2166136261;
  for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return names[h % names.length];
}

// Direction an animal faces when moving by (dx, dy) pixels; keeps `previous` when not moving.
// Horizontal wins ties, as the villagers' do.
export function facing(dx, dy, previous = 's') {
  if (!dx && !dy) return previous;
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'w' : 'e';
  return dy < 0 ? 'n' : 's';
}

// Animated sprite strips (props.fountain): { frames, frameSize: [w, h], frameMs } -> source x.
export function stripFrame(entry, ms) {
  const n = entry.frames || 1;
  const frame = Math.floor(Math.max(0, ms) / (entry.frameMs || 1000)) % n;
  return { sx: frame * entry.frameSize[0], sy: 0, w: entry.frameSize[0], h: entry.frameSize[1], frame };
}
