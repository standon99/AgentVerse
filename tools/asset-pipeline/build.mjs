// Regenerate assets/ from the two local art sources.
// usage: node build.mjs --generator <lpc-generator dir> --revised <lpc-revised dir> [--out <assets dir>]
//    or: LPC_GENERATOR=... LPC_REVISED=... node build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCharacters } from './lib/build-characters.mjs';
import { buildWorld } from './lib/build-world.mjs';
import { buildDam } from './lib/build-dam.mjs';
import { buildNature } from './lib/build-nature.mjs';
import { buildTown } from './lib/build-town.mjs';
import { buildHomes } from './lib/build-homes.mjs';
import { buildCity } from './lib/build-city.mjs';
import { buildProps } from './lib/build-props.mjs';
import { buildButterflies } from './lib/build-critters.mjs';
import { buildAnimals } from './lib/build-animals.mjs';
import { buildAudio } from './lib/build-audio.mjs';
import { buildAppIcon } from './lib/build-app-icon.mjs';
import { drawBookSheet, BOOK_PLACES } from './lib/book.mjs';
import { composeFrame } from './runtime/compose.mjs';
import { Img } from './lib/img.mjs';
import { measurePalette, CONVENTIONS, writeExamples } from './lib/kit.mjs';
import { PROJECT_CREDIT, PROJECT_AUTHOR } from './runtime/licences.mjs';
import { PRESETS, ARCHETYPE_GAPS } from './lib/presets.mjs';
import { THEMES } from './lib/themes.mjs';
import { writeCredits } from './lib/credits.mjs';
import { publishFolder } from './lib/publish.mjs';
import { BASE_SHEET, GAME_ANIMATIONS, DIRECTIONS } from './runtime/animations.mjs';
import { AUTOTILE_TABLE, describeTable, DUAL_TABLE, C_NW, C_NE, C_SW, C_SE } from './runtime/autotile.mjs';
import { ALLOWED_LICENCES } from './runtime/licences.mjs';

// Which existing animation (and tool) each villager action uses. No sowing, harvesting or
// building animation exists in the permissive art, and the hoe is share-alike only.
const ACTIONS = {
  sow: { animation: 'watering', tool: null, note: 'reaching down and forward, empty-handed: scattering or pressing in seed' },
  water: { animation: 'watering', tool: 'tool.watering_can' },
  harvest: { animation: 'tool_axe', tool: null, note: 'the two-handed downward swing with no tool reads as cutting or pulling a crop; there is no sickle or scythe under a permissive licence' },
  build: { animation: 'tool_hammer', tool: 'tool.hammer' },
  chop: { animation: 'tool_axe', tool: 'tool.axe' },
  mine: { animation: 'tool_axe', tool: 'tool.pickaxe', note: 'the pickaxe swung with the tool_axe body frames; at a quarry stand on an entrance tile facing north (buildings.quarry.workFrom), or beside a rock facing it' },
  fish: { animation: 'tool_rod', tool: 'tool.fishing_rod' },
  carry: { animation: 'walk', tool: null, note: 'add back.basket.round to the look while carrying (walk frames only)' },
  rest: { animation: 'sit', tool: null },
  read: { animation: 'sit', tool: null, pose: 1, prop: 'book', note: 'sit pose 1 (cross-legged; pose 2 on a bench) with characters.props.book drawn over the villager; under a tree, face south, east or west so the open book shows' },
  sit_bench: { animation: 'sit', tool: null, pose: 2, note: 'pose 2 faces south on the seat board (props.bench.seat)' },
  watch_water: { animation: 'idle', tool: null, note: 'stand on the bank facing the water' },
  draw_water: { animation: 'watering', tool: null, note: 'at the well, facing it: reaching down and forward reads as lowering and hauling the bucket' },
  browse_market: { animation: 'emote', tool: null, note: 'facing the stall or shop window; the emote poses read as pointing and weighing goods' },
  tend_animals: { animation: 'watering', tool: null, note: 'facing the animal or trough; reaching down to feed' },
  admire: { animation: 'emote', tool: null, note: 'facing the statue, fountain or keep' },
  celebrate: { animation: 'hop', tool: null },
};

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, env, d) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : process.env[env] || d;
};
const GEN = arg('--generator', 'LPC_GENERATOR');
const REV = arg('--revised', 'LPC_REVISED');
let OUT = path.resolve(arg('--out', 'ASSETS_OUT', path.join(here, '..', '..', 'assets')));
if (!GEN || !REV) {
  console.error('usage: node build.mjs --generator <lpc-generator dir> --revised <lpc-revised dir> [--out <dir>]\n(or set LPC_GENERATOR and LPC_REVISED)');
  process.exit(1);
}
for (const [n, d] of [['generator', GEN], ['revised', REV]]) if (!fs.existsSync(d)) { console.error(`${n} source not found: ${d}`); process.exit(1); }

// Build into a sibling folder and publish it only when everything succeeded, so a failed
// build never leaves assets/ half-written. Nothing in assets/ is hand-written: README.md is copied from here.
const FINAL = OUT;
OUT = `${FINAL}.building`;
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const files = {};

buildAppIcon(OUT, files);
const chars = buildCharacters(GEN, OUT, files);
const palette = measurePalette(path.resolve(REV));
const world = buildWorld(REV, OUT, files, palette);
buildNature(OUT, files, palette, world);
const town = buildTown(REV, OUT, files, palette);
const dam = buildDam(OUT, files, palette, world.features);
Object.assign(world.terrain.sets, town.terrainSets);
Object.assign(world.terrain.grounds, town.grounds);
Object.assign(world.terrain.waterBanks, town.waterBanks);
const examples = writeExamples(palette, OUT, files, { ...PROJECT_CREDIT });
// city buildings, furniture, vehicles and the quarry; the statue is a villager look cast in stone
const charManifest = { parts: chars.parts, presets: PRESETS, characters: { directions: DIRECTIONS, sheet: BASE_SHEET, animations: GAME_ANIMATIONS, materials: chars.materials } };
const outCache = new Map();
const loadOut = (rel) => { if (!outCache.has(rel)) outCache.set(rel, Img.load(path.join(OUT, rel))); const i = outCache.get(rel); return { width: i.w, height: i.h, data: i.data }; };
const city = buildCity(REV, OUT, files, palette, { manifest: charManifest, loadImg: loadOut, compose: composeFrame });
const props = buildProps(OUT, files, palette);
const homes = buildHomes(REV, OUT, files, palette);
const animals = buildAnimals(OUT, files);
const audio = await buildAudio(OUT, files);
// the open book drawn over a seated villager (the read action)
const bookFile = 'characters/props/book.sit.png';
drawBookSheet().save(path.join(OUT, bookFile));
files[bookFile] = { kind: 'character-prop', origin: 'project', credits: [{ ...PROJECT_CREDIT, sources: ['drawn in code: tools/asset-pipeline/lib/book.mjs (open book)'] }] };
const characterProps = {
  book: {
    file: bookFile, frameSize: 64, animation: 'sit', columns: 'sit pose 0, 1, 2: the same column as the villager frame', rows: DIRECTIONS,
    drawOrder: 'after every layer of the villager frame, at the same top-left (an overlay, not a part: it has no recolour slots)',
    places: BOOK_PLACES,
    note: 'n: the reader faces away, so the book lies open on the ground (poses 0, 1) or the bench (pose 2) beside them; w, e, s: open in the hands on the lap',
  },
};
const extraFiles = Object.values(examples).map((e) => e.grid);

// presets must use only imported parts and valid ramps; validated here
const manifest = {
  schema: 'agent-village-assets/1',
  note: 'Generated by tools/asset-pipeline/build.mjs. Do not edit by hand; see README.md.',
  tileSize: 32,
  allowedLicences: ALLOWED_LICENCES,
  sources: {
    generator: { name: 'Universal LPC Spritesheet Character Generator', url: chars.generatorRepo },
    revised: { name: 'LPC Revised (ElizaWy)', url: world.repo },
  },
  characters: {
    bodyTypes: ['male', 'female'],
    directions: DIRECTIONS,
    sheet: BASE_SHEET,
    animations: GAME_ANIMATIONS,
    materials: chars.materials,
    actions: ACTIONS,
    props: characterProps,
  },
  parts: chars.parts,
  presets: PRESETS,
  archetypeGaps: ARCHETYPE_GAPS,
  terrain: world.terrain,
  autotile: {
    scheme: 'corner-based (dual grid): see README.md "Autotile scheme" and runtime/autotile.mjs dualOps',
    cornerBits: { NW: C_NW, NE: C_NE, SW: C_SW, SE: C_SE },
    displayTile: 'display tile (i, j) has corners NW = cell (i-1, j-1), NE = (i, j-1), SW = (i-1, j), SE = (i, j); its top-left is at pixel (i*32 - 16, j*32 - 16)',
    dualTable: DUAL_TABLE,
    dualTableKey: 'index = corner mask (0..15); entry { whole: {from: "blob"|"inner"|"fill", x, y} } or { quads: {nw, ne, sw, se: whole} } for the two diagonal masks; x, y relative to the set origin; null for 0',
    separateSaddles: { 9: [8, 1], 6: [4, 2], note: 'for sets with a transparent outside (grass): draw the two convex corners whole, one over the other, so the region stays apart on a diagonal' },
    legacyCellTable: { note: 'the earlier cell-based 256-mask table; no longer used by the renderer, kept for reference', table: AUTOTILE_TABLE, quadrantTypes: describeTable() },
  },
  features: { ...world.features, ...town.features },
  buildings: { ...world.buildings, ...town.buildings, ...city.buildings, ...homes },
  connectors: { ...town.connectors, dam },
  growth: town.growth,
  props: { ...world.props, ...city.props, ...props },
  animals,
  effects: { ...world.effects, ...buildButterflies(OUT, files) },
  themes: THEMES,
  audio,
  customArt: { palette, conventions: CONVENTIONS, examples, projectAuthor: PROJECT_AUTHOR, dataFiles: extraFiles },
  buildNotes: { recolour: chars.report.dropped, excludedParts: chars.report.excluded },
  files,
};
validatePresets(manifest);
validateThemes(manifest);
fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
writeCredits(manifest, path.join(OUT, 'CREDITS.md'));
fs.copyFileSync(path.join(here, 'ASSETS-README.md'), path.join(OUT, 'README.md'));

// assets/ itself is never deleted: a dev server may be watching it (see lib/publish.mjs).
const published = publishFolder(OUT, FINAL);
OUT = FINAL;
const size = dirSize(OUT);
console.log(`assets written to ${OUT} (${published.written} files written, ${published.unchanged} unchanged, ${published.removed} removed)`);
console.log(`parts: ${Object.keys(chars.parts).length}, presets: ${Object.keys(PRESETS).length}, images: ${Object.values(files).filter((f) => f.kind !== 'audio').length}, sounds: ${Object.values(files).filter((f) => f.kind === 'audio').length}, size: ${(size / 1048576).toFixed(2)} MB`);
for (const d of chars.report.dropped) console.log(`note: ${d}`);
for (const d of chars.report.excluded) console.log(`excluded: ${d}`);

function validatePresets(m) {
  for (const [id, p] of Object.entries(m.presets)) {
    if (!m.characters.bodyTypes.includes(p.look.bodyType)) throw new Error(`preset ${id}: body type ${p.look.bodyType}`);
    if (!m.characters.materials.body.ramps[p.look.skin]) throw new Error(`preset ${id}: skin ${p.look.skin}`);
    if (!m.characters.materials.eye.ramps[p.look.eyes]) throw new Error(`preset ${id}: eyes ${p.look.eyes}`);
    for (const e of p.look.parts) {
      const part = m.parts[e.part];
      if (!part) throw new Error(`preset ${id}: unknown part ${e.part}`);
      if (!part.bodyTypes.includes(p.look.bodyType)) throw new Error(`preset ${id}: ${e.part} lacks ${p.look.bodyType}`);
      for (const [slot, ramp] of Object.entries(e.colors || {})) {
        const s = part.recolor.find((r) => r.slot === slot);
        if (!s) throw new Error(`preset ${id}: ${e.part} has no recolour slot ${slot}`);
        if (!m.characters.materials[s.material].ramps[ramp]) throw new Error(`preset ${id}: ${e.part} ${slot}: no ${s.material} ramp ${ramp}`);
      }
    }
    // record which game animations lose a layer for this preset
    p.incompleteAnimations = Object.keys(m.characters.animations).filter((a) => !m.characters.animations[a].tool && a !== 'watering')
      .filter((a) => p.look.parts.some((e) => !m.parts[e.part].animations[p.look.bodyType].includes(a)));
  }
}
function validateThemes(m) {
  for (const [tid, t] of Object.entries(m.themes)) {
    for (const [kind, ids] of Object.entries(t.features)) for (const id of ids) if (!m.features[id] && !m.buildings[id] && !m.props[id]) throw new Error(`theme ${tid}: feature ${kind} -> unknown sprite ${id}`);
    for (const [kind, id] of Object.entries(t.connectors || {})) if (!m.connectors[id] || m.connectors[id].kind !== kind) throw new Error(`theme ${tid}: connector ${kind} -> ${id}`);
    for (const fam of t.growthFamilies || []) for (const id of Object.values(fam)) if (!m.features[id]) throw new Error(`theme ${tid}: growth family -> unknown ${id}`);
    for (const [g, id] of Object.entries(t.ground)) if (!m.terrain.grounds[id]) throw new Error(`theme ${tid}: ground ${g} -> unknown ${id}`);
    for (const id of t.buildings) if (!m.buildings[id]) throw new Error(`theme ${tid}: unknown building ${id}`);
    for (const [kind, a] of Object.entries(t.animals || {})) {
      if (!m.animals[a.sprite]) throw new Error(`theme ${tid}: animal ${kind} -> unknown ${a.sprite}`);
      for (const v of a.variants) if (!m.animals[a.sprite].variants[v]) throw new Error(`theme ${tid}: animal ${kind} has no variant ${v}`);
    }
    for (const id of t.presets) if (!m.presets[id]) throw new Error(`theme ${tid}: unknown preset ${id}`);
  }
}
function dirSize(d) {
  return fs.readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? dirSize(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
}
