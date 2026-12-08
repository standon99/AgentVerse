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

/** ICNS chunks as [output size, master size, integer scale, chunk type]. Output size is the canvas size. */
export const ICNS_SIZES = [
  [16, 16, 1, 'icp4'],
  [32, 24, 1, 'icp5'],
  [64, 24, 2, 'icp6'],
  [128, 32, 3, 'ic07'],
  [256, 32, 6, 'ic08'],
  [512, 32, 13, 'ic09'],
  [1024, 32, 26, 'ic10'],
  [32, 24, 1, 'ic11'],
  [64, 24, 2, 'ic12'],
  [256, 32, 6, 'ic13'],
  [512, 32, 13, 'ic14'],
];

/** Standalone PNGs as [output size, master size, integer scale, filename]. Output size is the canvas size. */
export const PNG_SIZES = [
  [512, 32, 16, 'icon.png'],
  [32, 32, 1, 'icon-32.png'],
];
