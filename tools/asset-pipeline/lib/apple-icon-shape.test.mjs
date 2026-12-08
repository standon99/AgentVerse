import assert from 'node:assert/strict';
import test from 'node:test';
import { appleIconCoverage, appleIconPolygon } from './apple-icon-shape.mjs';

const canvas = 1024;
const mask = appleIconCoverage(canvas);
const polygon = appleIconPolygon(canvas);
const area = (coverage) => coverage.reduce((sum, value) => sum + value, 0);
const at = (x, y) => mask[y * canvas + x];

function distanceToSegment(x, y, [startX, startY], [endX, endY]) {
  const deltaX = endX - startX;
  const deltaY = endY - startY;
  const position = ((x - startX) * deltaX + (y - startY) * deltaY) / (deltaX ** 2 + deltaY ** 2);
  const fraction = Math.max(0, Math.min(1, position));
  return Math.hypot(x - startX - fraction * deltaX, y - startY - fraction * deltaY);
}

test('the coverage has all grid symmetries and leaves the margin and body corners empty', () => {
  for (let y = 0; y < canvas; y++) {
    for (let x = 0; x < canvas; x++) {
      const coverage = at(x, y);
      assert(coverage >= 0 && coverage <= 1);
      assert(Math.abs(coverage - at(canvas - 1 - x, y)) < 1e-10);
      assert(Math.abs(coverage - at(x, canvas - 1 - y)) < 1e-10);
      assert.equal(coverage, at(y, x));
      if (Math.min(x, y) < 100 || Math.max(x, y) >= 924) assert.equal(coverage, 0);
    }
  }
  for (const [x, y] of [[512, 512], [100, 512], [923, 512], [512, 100], [512, 923]]) {
    assert.equal(at(x, y), 1);
  }
  for (const [x, y] of [[100, 100], [923, 100], [100, 923], [923, 923]]) {
    assert.equal(at(x, y), 0);
  }
});

test('partial coverage occurs only near the boundary', () => {
  let partialPixels = 0;
  for (let y = 0; y < canvas; y++) {
    for (let x = 0; x < canvas; x++) {
      if (at(x, y) === 0 || at(x, y) === 1) continue;
      partialPixels++;
      assert(polygon.some((start, index) =>
        distanceToSegment(x + 0.5, y + 0.5, start, polygon[(index + 1) % polygon.length]) < 1.5));
    }
  }
  assert(partialPixels > 0);
});

test('the area falls near a circular rounded square and scales with the square of the canvas', () => {
  const circularArea = 824 ** 2 - (4 - Math.PI) * 185.4 ** 2;
  const coveredArea = area(mask);
  assert(coveredArea >= circularArea * 0.985 && coveredArea <= circularArea * 1.001);
  assert(Math.abs(area(appleIconCoverage(512)) - coveredArea / 4) < 2);
  assert.deepEqual(appleIconPolygon(512), polygon.map(([x, y]) => [x / 2, y / 2]));
});

test('the flattened cubics join at their shared endpoints and form a convex polygon', () => {
  const joins = [
    [924 - 1.52866483 * 185.4, 100],
    [924 - 0.63149399 * 185.4, 100 + 0.07491100 * 185.4],
    [924 - 0.07491100 * 185.4, 100 + 0.63149399 * 185.4],
    [924, 100 + 1.52866483 * 185.4],
  ];
  for (const [index, [x, y]] of joins.entries()) {
    const vertex = index * 32;
    assert(Math.hypot(polygon[vertex][0] - x, polygon[vertex][1] - y) < 1e-10);
    for (const neighbor of [vertex - 1, vertex + 1]) {
      if (neighbor < 0 || neighbor > 96) continue;
      assert(Math.hypot(polygon[neighbor][0] - x, polygon[neighbor][1] - y) < 9);
    }
  }
  for (const [index, [x, y]] of polygon.entries()) {
    const [nextX, nextY] = polygon[(index + 1) % polygon.length];
    const [endX, endY] = polygon[(index + 2) % polygon.length];
    const turn = (nextX - x) * (endY - nextY) - (nextY - y) * (endX - nextX);
    assert(turn >= 0);
  }
});
