import { test } from 'node:test';
import assert from 'node:assert/strict';
import { damPiece } from './dam.mjs';

for (const axis of ['row', 'column']) {
  test(`dam connector on a ${axis}`, () => {
    for (const [hasBefore, hasAfter, spillway, piece] of [
      [false, false, false, 'lone'], [false, false, true, 'lone'],
      [false, true, false, 'start'], [true, false, false, 'end'],
      [true, true, false, 'middle'], [true, true, true, 'spillway'],
      [true, false, true, 'spillway'], [false, true, true, 'spillway'],
    ]) assert.deepEqual(damPiece({ axis, hasBefore, hasAfter, spillway }), { axis, piece });
  });
}
