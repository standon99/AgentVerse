// Villager animation data, shared by the build (which writes it into the
// manifest) and by the reference composer. Facts mirrored from the generator:
// sources/state/constants.ts (frame cycles) and sources/custom-animations.ts
// (tool animations built from body thrust/slash frames, 128px frames, body centred).

export const DIRECTIONS = ['n', 'w', 's', 'e'];

// Packed sheet for every non-tool layer: 64px frames, each base animation is
// 4 rows (n, w, s, e) starting at `row` (in 64px units), up to `maxFrames` wide.
export const BASE_SHEET = {
  frameSize: 64,
  width: 9 * 64,
  height: 28 * 64,
  animations: {
    idle: { row: 0, maxFrames: 9 },
    walk: { row: 4, maxFrames: 9 },
    sit: { row: 8, maxFrames: 9 },
    jump: { row: 12, maxFrames: 9 },
    emote: { row: 16, maxFrames: 9 },
    thrust: { row: 20, maxFrames: 9 },
    slash: { row: 24, maxFrames: 9 },
  },
};

const seq = (base, cols, tool = false) => cols.map((col) => (tool ? { base, col, toolCol: col } : { base, col }));

// Animations the game plays. Each frame names the base animation and column
// the body (and every non-tool layer) is drawn from. Tool frames also give
// `toolCol`, the column in the tool's own 128px sheet. `frameMs` is a suggestion.
export const GAME_ANIMATIONS = {
  idle: { frameSize: 64, frameMs: 400, loop: true, frames: seq('idle', [0, 0, 1]) },
  walk: { frameSize: 64, frameMs: 100, loop: true, frames: seq('walk', [1, 2, 3, 4, 5, 6, 7, 8]) },
  sit: { frameSize: 64, frameMs: 1000, loop: false, poses: true, frames: seq('sit', [0, 1, 2]) },
  hop: { frameSize: 64, frameMs: 90, loop: false, frames: seq('jump', [0, 1, 2, 3, 4, 1]) },
  emote: { frameSize: 64, frameMs: 500, loop: false, poses: true, frames: seq('emote', [0, 1, 2]) },
  tool_rod: {
    frameSize: 128, frameMs: 120, loop: false, tool: 'tool_rod',
    frames: [0, 1, 2, 3, 4, 5, 4, 4, 4, 5, 4, 2, 3].map((col, i) => ({ base: 'thrust', col, toolCol: i })),
  },
  tool_hammer: { frameSize: 128, frameMs: 90, loop: true, tool: 'tool_hammer', frames: seq('slash', [5, 5, 4, 4, 1, 0, 0, 0, 0], true) },
  tool_axe: { frameSize: 128, frameMs: 90, loop: true, tool: 'tool_axe', frames: seq('slash', [5, 5, 4, 4, 3, 1, 0, 0, 0, 0], true) },
  watering: { frameSize: 64, frameMs: 150, loop: false, frames: seq('thrust', [0, 1, 4, 4, 4, 4, 5]) },
};
