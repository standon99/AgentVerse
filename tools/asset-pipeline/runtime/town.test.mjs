// node --test runtime/
import test from 'node:test';
import assert from 'node:assert/strict';
import { N, E, S, W, connectionMask, connectorPiece, gatePiece, bridgeOrientation, bridgePieces, constructionPiece } from './town.mjs';
import { isProjectCredit, PROJECT_CREDIT, PROJECT_AUTHOR } from './licences.mjs';

const grid = (rows) => (x, y) => rows[y]?.[x] ?? ' ';
const KIND = { '#': 'wall', '+': 'fence', 'G': 'gate', '~': null, ' ': null };
const kindAt = (rows) => (x, y) => KIND[grid(rows)(x, y)] ?? null;
const pieces16 = (p) => Object.fromEntries(Array.from({ length: 16 }, (_, m) => [m, `${p}.${m}`]));
const wall = { connectsTo: ['wall', 'gate'], pieces: pieces16('wall') };
const fence = { connectsTo: ['fence', 'gate'], pieces: pieces16('fence') };
const gate = { connectsTo: ['wall', 'fence'], pieces: { ew_fence: 'g.ew_fence', ns_fence: 'g.ns_fence', ew_wall: 'g.ew_wall', ns_wall: 'g.ns_wall' } };

test('connection mask has one bit per linked orthogonal neighbour', () => {
  const at = grid([' # ', '###', ' # ']);
  const linked = (x, y) => at(x, y) === '#';
  assert.equal(connectionMask(linked, 1, 1), N | E | S | W);
  assert.equal(connectionMask(linked, 0, 1), E);
  assert.equal(connectionMask(linked, 1, 0), S);
  assert.equal(connectionMask(() => false, 5, 5), 0);
});

test('walls pick straight runs, corners, T-junctions, ends and posts; gates join them', () => {
  const rows = [
    '#####',
    '#   #',
    '##G##',
    '  #  ',
    '     ',
    ' #   ',
  ];
  const at = kindAt(rows);
  assert.equal(connectorPiece(wall, at, 0, 0), `wall.${E | S}`); // corner
  assert.equal(connectorPiece(wall, at, 2, 0), `wall.${E | W}`); // straight
  assert.equal(connectorPiece(wall, at, 0, 1), `wall.${N | S}`); // straight, north-south
  assert.equal(connectorPiece(wall, at, 1, 2), `wall.${E | W}`); // runs into the gate
  assert.equal(connectorPiece(wall, at, 2, 3), `wall.${N}`); // end under the gate
  assert.equal(connectorPiece(wall, at, 1, 5), 'wall.0'); // single post
  assert.equal(connectorPiece(fence, kindAt(['+++', ' + ']), 1, 0), `fence.${E | S | W}`); // T-junction
  assert.equal(connectorPiece(fence, kindAt([' + ', '+++', ' + ']), 1, 1), 'fence.15'); // crossing
});

test('gate orientation and style come from its neighbours', () => {
  assert.equal(gatePiece(gate, kindAt(['#G#']), 1, 0), 'g.ew_wall');
  assert.equal(gatePiece(gate, kindAt(['+G+']), 1, 0), 'g.ew_fence');
  assert.equal(gatePiece(gate, kindAt(['+', 'G', '+']), 0, 1), 'g.ns_fence');
  assert.equal(gatePiece(gate, kindAt(['#', 'G', '+']), 0, 1), 'g.ns_wall');
  assert.equal(gatePiece(gate, kindAt(['G']), 0, 0), 'g.ew_fence'); // alone: east-west fence gate
});

const bridge = {
  pieces: {
    ew: { mid: { back: 'ew.mid.back', front: 'ew.mid.front' }, end_w: { back: 'ew.w.back', front: 'ew.w.front' }, end_e: { back: 'ew.e.back', front: 'ew.e.front' } },
    ns: { mid: { deck: 'ns.mid' }, end_n: { deck: 'ns.n' }, end_s: { deck: 'ns.s' } },
  },
};
const map = (rows, bridges) => ({
  isWater: (x, y) => grid(rows)(x, y) === '~' || bridges.has(`${x},${y}`),
  isBridge: (x, y) => bridges.has(`${x},${y}`),
});

test('a bridge over a one-tile stream runs across the stream', () => {
  const ns = map([' ~ ', ' ~ ', ' ~ '], new Set(['1,1'])); // stream flows north-south
  assert.equal(bridgeOrientation(ns.isBridge, ns.isWater, 1, 1), 'ew');
  const r = bridgePieces(bridge, ns.isBridge, ns.isWater, 1, 1);
  assert.deepEqual(r.pieces.map((p) => [p.id, p.dx, p.dy, p.layer]), [
    ['ew.mid.back', 0, 0, 'deck'], ['ew.mid.front', 0, 0, 'front'],
    ['ew.w.back', -1, 0, 'deck'], ['ew.w.front', -1, 0, 'front'],
    ['ew.e.back', 1, 0, 'deck'], ['ew.e.front', 1, 0, 'front'],
  ]);
  const ew = map(['   ', '~~~', '   '], new Set(['1,1'])); // stream flows east-west
  const r2 = bridgePieces(bridge, ew.isBridge, ew.isWater, 1, 1);
  assert.equal(r2.orientation, 'ns');
  assert.deepEqual(r2.pieces.map((p) => [p.id, p.dx, p.dy]), [['ns.mid', 0, 0], ['ns.n', 0, -1], ['ns.s', 0, 1]]);
});

test('wider water repeats the middle piece; landings only on the banks', () => {
  const rows = [' ~~~ ', ' ~~~ ', ' ~~~ '];
  const b = new Set(['1,1', '2,1', '3,1']);
  const m = map(rows, b);
  const ids = (x) => bridgePieces(bridge, m.isBridge, m.isWater, x, 1).pieces.map((p) => `${p.id}@${p.dx}`);
  assert.deepEqual(ids(1), ['ew.mid.back@0', 'ew.mid.front@0', 'ew.w.back@-1', 'ew.w.front@-1']);
  assert.deepEqual(ids(2), ['ew.mid.back@0', 'ew.mid.front@0']);
  assert.deepEqual(ids(3), ['ew.mid.back@0', 'ew.mid.front@0', 'ew.e.back@1', 'ew.e.front@1']);
});

test('construction tiles link to their own site only', () => {
  const con = { stages: ['staked', 'frame', 'nearly_done'], pieces: { frame: pieces16('c'), staked: pieces16('s'), nearly_done: pieces16('n') } };
  const site = (x, y) => x >= 0 && x < 3 && y >= 0 && y < 2;
  assert.equal(constructionPiece(con, 'frame', site, 0, 0), `c.${E | S}`);
  assert.equal(constructionPiece(con, 'frame', site, 1, 1), `c.${N | E | W}`);
  assert.equal(constructionPiece(con, 'staked', (x, y) => x === 0 && y === 0, 0, 0), 's.0');
  assert.throws(() => constructionPiece(con, 'done', site, 0, 0), /unknown construction stage/);
});

test('only the exact project credit counts as project-made', () => {
  assert.ok(isProjectCredit({ ...PROJECT_CREDIT }));
  assert.ok(!isProjectCredit({ ...PROJECT_CREDIT, usedUnder: ['CC-BY 4.0'] }));
  assert.ok(!isProjectCredit({ ...PROJECT_CREDIT, urls: ['https://example.org'] }));
  assert.ok(!isProjectCredit({ ...PROJECT_CREDIT, authors: [PROJECT_AUTHOR, 'Someone'] }));
  assert.ok(!isProjectCredit({ ...PROJECT_CREDIT, projectMade: undefined }));
});
