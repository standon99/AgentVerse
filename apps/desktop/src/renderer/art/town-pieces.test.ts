import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readManifest, type BridgeConnector, type ConstructionConnector, type GateConnector, type MaskConnector } from './manifest.js';
import { bridgePieces, connectorPiece, constructionPiece, damPiece, gatePiece } from './town-pieces.js';

const repo = resolve(import.meta.dirname, '../../../../..');
const raw: unknown = JSON.parse(readFileSync(resolve(repo, 'assets/manifest.json'), 'utf8'));
const manifest = readManifest(raw);
const connectors = manifest.connectors ?? {};

interface Reference {
  connectorPiece: (c: unknown, kindAt: (x: number, y: number) => string | null, x: number, y: number) => string;
  constructionPiece: (c: unknown, stage: string, same: (x: number, y: number) => boolean, x: number, y: number) => string;
  gatePiece: (c: unknown, kindAt: (x: number, y: number) => string | null, x: number, y: number) => string;
  bridgePieces: (c: unknown, isBridge: (x: number, y: number) => boolean, isWater: (x: number, y: number) => boolean, x: number, y: number) => unknown;
}
async function reference(): Promise<Reference> {
  return (await import(/* @vite-ignore */ pathToFileURL(resolve(repo, 'tools/asset-pipeline/runtime/town.mjs')).href)) as Reference;
}

/** A 12 x 10 map of kinds with every junction: runs, corners, T, crossing, gates, loose posts. */
const KINDS = [
  '............',
  '.WWWWGWW.FFF',
  '.W.......F.F',
  '.W.FFF..GWFF',
  '.WWWG.F..W..',
  '......F.....',
  '.F.W.FGF.WG.',
  '.F.W.F.F.W..',
  '.FGW.FFF.WWW',
  '............',
];
const GLYPH: Record<string, string> = { W: 'wall', F: 'fence', G: 'gate' };
const kindAt = (x: number, y: number): string | null => GLYPH[KINDS[y]?.[x] ?? '.'] ?? null;

describe('walls, fences and gates', () => {
  it('pick the same sprite as the reference on every cell', async () => {
    const ref = await reference();
    for (let y = -1; y <= 10; y++) {
      for (let x = -1; x <= 12; x++) {
        expect(connectorPiece(connectors['wall_stone'] as MaskConnector, kindAt, x, y)).toBe(ref.connectorPiece(connectors['wall_stone'], kindAt, x, y));
        expect(connectorPiece(connectors['fence_wood'] as MaskConnector, kindAt, x, y)).toBe(ref.connectorPiece(connectors['fence_wood'], kindAt, x, y));
        expect(gatePiece(connectors['gate_wood'] as GateConnector, kindAt, x, y)).toBe(ref.gatePiece(connectors['gate_wood'], kindAt, x, y));
      }
    }
  });

  it('link walls to gates but not to fences, and run a lone gate north-south', () => {
    const wall = connectors['wall_stone'] as MaskConnector;
    expect(connectorPiece(wall, (x, y) => (x === 1 && y === 0 ? 'fence' : null), 1, 1)).toBe(wall.pieces['0']);
    expect(connectorPiece(wall, (x, y) => (x === 2 && y === 1 ? 'gate' : null), 1, 1)).toBe(wall.pieces['2']);
    const gate = connectors['gate_wood'] as GateConnector;
    expect(gatePiece(gate, (x, y) => (x === 1 && y === 0 ? 'wall' : null), 1, 1)).toBe(gate.pieces['ns_wall']);
    expect(gatePiece(gate, () => null, 1, 1)).toBe(gate.pieces['ew_fence']);
  });
});

describe('construction sites', () => {
  it('tile a 4 x 3 site like the reference, every stage, and an L shape', async () => {
    const ref = await reference();
    const connector = connectors['construction'] as ConstructionConnector;
    const rects = [
      (x: number, y: number) => x >= 2 && x < 6 && y >= 1 && y < 4,
      (x: number, y: number) => (x === 3 && y >= 0 && y < 4) || (y === 3 && x >= 3 && x < 6),
    ];
    for (const same of rects) {
      for (const stage of connector.stages) {
        for (let y = -1; y < 6; y++) for (let x = -1; x < 8; x++) {
          if (!same(x, y)) continue;
          expect(constructionPiece(connector, stage, same, x, y)).toBe(ref.constructionPiece(connector, stage, same, x, y));
        }
      }
    }
    // A 4 x 3 site: corners, edges and the middle each get their own piece.
    const four = rects[0] as (x: number, y: number) => boolean;
    const ids = new Set<string | undefined>();
    for (let y = 1; y < 4; y++) for (let x = 2; x < 6; x++) ids.add(constructionPiece(connector, 'frame', four, x, y));
    expect(ids.size).toBe(9);
    expect(() => constructionPiece(connector, 'finished', four, 2, 1)).toThrow(/stage/);
  });
});

describe('bridges', () => {
  const bridge = connectors['bridge_wood'] as BridgeConnector;
  // A north-south stream at x = 1 crossed by a bridge at y = 3, an east-west stream at y = 8 crossed
  // at x = 5, and a lake with a three-cell bridge.
  const water = new Set<string>();
  const bridges = new Set<string>(['1,3', '5,8', '9,3', '10,3', '11,3']);
  for (let y = 0; y < 10; y++) water.add(`1,${y}`);
  for (let x = 0; x < 8; x++) water.add(`${x},8`);
  for (let y = 1; y < 6; y++) for (let x = 8; x < 13; x++) water.add(`${x},${y}`);
  const isBridge = (x: number, y: number): boolean => bridges.has(`${x},${y}`);
  const isWater = (x: number, y: number): boolean => water.has(`${x},${y}`);

  it('match the reference on every bridge cell', async () => {
    const ref = await reference();
    for (const key of bridges) {
      const [x, y] = key.split(',').map(Number) as [number, number];
      expect(bridgePieces(bridge, isBridge, isWater, x, y)).toEqual(ref.bridgePieces(bridge, isBridge, isWater, x, y));
    }
  });

  it('run across the stream, with a landing on each bank, deck behind villagers and rail in front', () => {
    const across = bridgePieces(bridge, isBridge, isWater, 1, 3);
    expect(across.orientation).toBe('ew');
    expect(across.pieces.map((p) => [p.id, p.dx, p.layer])).toEqual([
      ['bridge.ew_mid.back', 0, 'deck'],
      ['bridge.ew_mid.front', 0, 'front'],
      ['bridge.ew_end_w.back', -1, 'deck'],
      ['bridge.ew_end_w.front', -1, 'front'],
      ['bridge.ew_end_e.back', 1, 'deck'],
      ['bridge.ew_end_e.front', 1, 'front'],
    ]);
    const lengthways = bridgePieces(bridge, isBridge, isWater, 5, 8);
    expect(lengthways.orientation).toBe('ns');
    expect(lengthways.pieces.map((p) => [p.id, p.dy])).toEqual([['bridge.ns_mid', 0], ['bridge.ns_end_n', -1], ['bridge.ns_end_s', 1]]);
  });
});

it('matches the reference for every dam piece', async () => {
  const reference = (await import(/* @vite-ignore */ pathToFileURL(resolve(repo, 'tools/asset-pipeline/runtime/dam.mjs')).href)) as { damPiece: typeof damPiece };
  for (const axis of ['row', 'column'] as const) {
    for (const mask of Array.from({ length: 8 }, (_, index) => index)) {
      const tile = { axis, spillway: (mask & 1) !== 0, hasBefore: (mask & 2) !== 0, hasAfter: (mask & 4) !== 0 };
      expect(damPiece(tile)).toEqual(reference.damPiece(tile));
    }
  }
});
