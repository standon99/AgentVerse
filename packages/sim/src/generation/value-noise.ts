/**
 * Smooth 2D value noise: random values on an integer lattice, blended with a smoothstep. Pure
 * integer hashing of the lattice point, so it needs no tables and depends only on the seed.
 */
export class ValueNoise {
  private readonly seed: number;

  constructor(seed: number) {
    this.seed = seed >>> 0;
  }

  /** Noise in [0, 1) at a real-valued point. */
  at(x: number, y: number): number {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = smooth(x - x0);
    const ty = smooth(y - y0);
    const a = this.lattice(x0, y0);
    const b = this.lattice(x0 + 1, y0);
    const c = this.lattice(x0, y0 + 1);
    const d = this.lattice(x0 + 1, y0 + 1);
    return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
  }

  /** Fractal sum of octaves, each twice the frequency and half the weight; normalised to [0, 1). */
  fractal(x: number, y: number, octaves: number): number {
    let sum = 0;
    let weight = 1;
    let total = 0;
    let freq = 1;
    for (let o = 0; o < octaves; o++) {
      // Offsetting each octave hides the lattice alignment between octaves.
      sum += this.at(x * freq + o * 17.31, y * freq + o * 9.73) * weight;
      total += weight;
      weight *= 0.5;
      freq *= 2;
    }
    return sum / total;
  }

  private lattice(x: number, y: number): number {
    let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ this.seed;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
