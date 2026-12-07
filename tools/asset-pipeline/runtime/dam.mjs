/** The piece name within one axis of a dam connector. */
export function damPiece({ axis, spillway, hasBefore, hasAfter }) {
  const piece = !hasBefore && !hasAfter ? 'lone'
    : spillway ? 'spillway'
    : !hasBefore ? 'start'
    : !hasAfter ? 'end'
    : 'middle';
  return { axis, piece };
}
