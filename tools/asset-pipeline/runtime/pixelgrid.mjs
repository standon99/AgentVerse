// Palette-index grids <-> RGBA pixels. Plain JavaScript, no dependencies.
//
// A grid is { width, height, transparentIndex, rows: [[index, ...], ...] } (rows top to bottom).
// A palette is { transparentIndex, colours: [null | '#rrggbb', ...] } (manifest.customArt.palette).
// Images are { width, height, data } with RGBA bytes, as in compose.mjs.

export function hexToRgb(h) {
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

export function gridToRgba(grid, palette) {
  const t = grid.transparentIndex ?? palette.transparentIndex ?? 0;
  const height = grid.rows.length;
  const width = grid.rows[0]?.length ?? 0;
  if ((grid.width && grid.width !== width) || (grid.height && grid.height !== height)) throw new Error(`grid says ${grid.width}x${grid.height} but rows are ${width}x${height}`);
  const data = new Uint8Array(width * height * 4);
  const rgb = palette.colours.map((c) => (c ? hexToRgb(c) : null));
  grid.rows.forEach((row, y) => {
    if (row.length !== width) throw new Error(`row ${y} has ${row.length} cells, expected ${width}`);
    row.forEach((v, x) => {
      if (v === t) return;
      const c = rgb[v];
      if (!c) throw new Error(`row ${y}, column ${x}: no palette colour ${v}`);
      data.set([c[0], c[1], c[2], 255], (y * width + x) * 4);
    });
  });
  return { width, height, data };
}

// Pixels back to a grid. Alpha below 128 becomes the transparent index. Other
// pixels must match a palette colour exactly, unless `nearest` is set (for
// imported pictures), which picks the closest palette colour (redmean distance).
export function rgbaToGrid(img, palette, { nearest = false } = {}) {
  const t = palette.transparentIndex ?? 0;
  const list = palette.colours.map((c, i) => (c && i !== t ? [i, hexToRgb(c)] : null)).filter(Boolean);
  const exact = new Map(list.map(([i, c]) => [c.join(','), i]));
  const rows = [];
  for (let y = 0; y < img.height; y++) {
    const row = [];
    for (let x = 0; x < img.width; x++) {
      const k = (y * img.width + x) * 4;
      if (img.data[k + 3] < 128) { row.push(t); continue; }
      const c = [img.data[k], img.data[k + 1], img.data[k + 2]];
      let i = exact.get(c.join(','));
      if (i === undefined) {
        if (!nearest) throw new Error(`pixel ${x},${y} (${c}) is not a palette colour`);
        let best = Infinity;
        for (const [j, p] of list) {
          const rm = (c[0] + p[0]) / 2, dr = c[0] - p[0], dg = c[1] - p[1], db = c[2] - p[2];
          const d = (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
          if (d < best) { best = d; i = j; }
        }
      }
      row.push(i);
    }
    rows.push(row);
  }
  return { width: img.width, height: img.height, transparentIndex: t, rows };
}
