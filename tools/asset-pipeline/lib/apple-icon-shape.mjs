// Apple's macOS icon grid uses an 824-pixel body and a 185.4-pixel radius on a 1024-pixel canvas.
const bodyFraction = 824 / 1024;
const radiusFraction = 185.4 / 1024;
const segmentsPerCubic = 32;
const samplesPerRow = 4;

// Reverse-engineered Apple continuous corner, in radii from the top-right vertex.
const cornerStart = [-1.52866483, 0];
const cornerCubics = [
  [[-1.08849296, 0], [-0.86840694, 0], [-0.63149399, 0.07491100]],
  [[-0.37282401, 0.16905999], [-0.16905999, 0.37282401], [-0.07491100, 0.63149399]],
  [[0, 0.86840694], [0, 1.08849296], [0, 1.52866483]],
];

function flattenCorner() {
  const points = [cornerStart];
  for (const [firstControl, secondControl, end] of cornerCubics) {
    const start = points.at(-1);
    for (let step = 1; step <= segmentsPerCubic; step++) {
      const time = step / segmentsPerCubic;
      const remaining = 1 - time;
      points.push(start.map((coordinate, axis) =>
        remaining ** 3 * coordinate
        + 3 * remaining ** 2 * time * firstControl[axis]
        + 3 * remaining * time ** 2 * secondControl[axis]
        + time ** 3 * end[axis]));
    }
  }
  return points;
}

/** Returns the clockwise boundary vertices, with an implicit closing edge. */
export function appleIconPolygon(canvas) {
  const centre = canvas / 2;
  const halfBody = canvas * bodyFraction / 2;
  const radius = canvas * radiusFraction;
  const topRight = flattenCorner().map(([x, y]) => [halfBody + radius * x, -halfBody + radius * y]);
  const reverse = topRight.slice().reverse();
  return [
    ...topRight,
    ...reverse.map(([x, y]) => [x, -y]),
    ...topRight.map(([x, y]) => [-x, -y]),
    ...reverse.map(([x, y]) => [-x, y]),
  ].map(([x, y]) => [centre + x, centre + y]);
}

/** Returns row-major pixel coverage from four evenly spaced horizontal samples per row. */
export function appleIconCoverage(canvas) {
  const polygon = appleIconPolygon(canvas);
  const edges = polygon.map(([x, y], index) => {
    const [nextX, nextY] = polygon[(index + 1) % polygon.length];
    return { x, y, nextX, nextY };
  }).filter(({ y, nextY }) => y !== nextY);
  const coverage = new Float64Array(canvas * canvas);
  for (let row = 0; row < canvas; row++) {
    for (let sample = 0; sample < samplesPerRow; sample++) {
      const scanY = row + (sample + 0.5) / samplesPerRow;
      let left = Infinity;
      let right = -Infinity;
      for (const { x, y, nextX, nextY } of edges) {
        if (scanY < Math.min(y, nextY) || scanY >= Math.max(y, nextY)) continue;
        const crossing = x + (scanY - y) / (nextY - y) * (nextX - x);
        left = Math.min(left, crossing);
        right = Math.max(right, crossing);
      }
      for (let column = Math.floor(left); column < Math.ceil(right); column++) {
        const overlap = Math.min(right, column + 1) - Math.max(left, column);
        coverage[row * canvas + column] += overlap / samplesPerRow;
      }
    }
  }
  // Average with the transposed sweep so neither axis is favoured at diagonal edges.
  for (let row = 0; row < canvas; row++) {
    for (let column = 0; column < row; column++) {
      const first = row * canvas + column;
      const second = column * canvas + row;
      const average = (coverage[first] + coverage[second]) / 2;
      coverage[first] = average;
      coverage[second] = average;
    }
  }
  return coverage;
}
