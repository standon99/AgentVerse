/** ICO entries as [output size, master size, integer scale]. Output size is the canvas size. */
export const ICO_SIZES = [
  [16, 16, 1],
  [24, 24, 1],
  [32, 32, 1],
  [48, 24, 2],
  [64, 32, 2],
  [128, 32, 4],
  [256, 32, 8],
];

/**
 * ICNS chunks as [canvas size, master size, integer scale, chunk type, use Apple shape].
 * `ic04` and `ic05` are written as ARGB data, the others as PNG (see icns-argb.mjs).
 */
export const ICNS_SIZES = [
  [16, 16, 1, 'ic04', false],
  [32, 24, 1, 'ic05', true],
  [128, 32, 3, 'ic07', true],
  [256, 32, 6, 'ic08', true],
  [512, 32, 13, 'ic09', true],
  [1024, 32, 26, 'ic10', true],
  [32, 24, 1, 'ic11', true],
  [64, 24, 2, 'ic12', true],
  [256, 32, 6, 'ic13', true],
  [512, 32, 13, 'ic14', true],
];

/** Standalone PNGs as [output size, master size, integer scale, filename]. Output size is the canvas size. */
export const PNG_SIZES = [
  [512, 32, 16, 'icon.png'],
  [32, 32, 1, 'icon-32.png'],
];
