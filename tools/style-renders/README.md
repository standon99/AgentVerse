# Style renders

Throwaway scripts that compose three candidate art styles for the village from
local copies of two open art sources, so a style can be chosen before any real
art pipeline exists. Not part of the npm workspaces.

## Regenerate everything

Needs Node 26 on PATH, and local copies of:

- the Universal LPC Spritesheet Character Generator repository (`lpc-generator`)
- ElizaWy's LPC Revised repository (`lpc-revised`)

```sh
cd tools/style-renders
npm install
node render-all.mjs --generator <path to lpc-generator> --revised <path to lpc-revised>
# or: LPC_GENERATOR=... LPC_REVISED=... node render-all.mjs
# options: --out <dir> (default ../../art-renders), --scale <n> (default 3)
```

Writes to `art-renders/` (gitignored): `style-a-revised.png`,
`style-b-generator.png`, `style-c-small-folk.png`, `comparison.png`,
`character-lineup.png` and `CREDITS-<style>.md`. The run fails if any
generator part used is not available under CC0, OGA-BY or CC-BY.

Licence counts over the generator's sheet definitions:

```sh
node count-licences.mjs <path to lpc-generator> [--json out.json]
```

## Files

- `render-all.mjs`: builds the three scenes, comparison, lineup and credits.
- `count-licences.mjs`: counts parts per category and body type by licence class.
- `lib/scene.mjs`: the shared scene layout (map, props, villager slots, speech bubble).
- `lib/terrain.mjs`: autotiler for LPC Revised terrain sheets.
- `lib/generator.mjs`: reads generator sheet definitions and palettes, composes frames, records credits.
- `lib/revised.mjs`: reads LPC Revised character layers and `Credits.txt` files.
- `lib/cast-generator.mjs`, `lib/cast-revised.mjs`: the villagers for each style.
- `lib/palette.mjs`: the fixed warm palette used to palette-lock style C.
- `lib/img.mjs`, `lib/font.mjs`: PNG helpers (nearest-neighbour only) and a 5x7 bitmap font.
- `inspect.mjs`, `probe-cast.mjs`, `probe-revised.mjs`: dev helpers used to read
  sheets (crop, upscale, grid overlay) and preview villagers.

Nothing here runs code from the art repositories; it only reads their PNG and JSON files.
