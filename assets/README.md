# assets/

Generated art for Agent Village: layered villager parts, terrain, world
features, buildings, props and effects, plus `manifest.json` describing all of
it. Written for the engineer building the renderer.

**Do not edit by hand.** Regenerate with `npm run assets:build` (see
`tools/asset-pipeline/README.md`); verify with `npm run assets:check`, which
needs no art sources. Every image is third-party art under CC0, OGA-BY or CC-BY;
see `CREDITS.md` (by author) and `manifest.files` (per file). Ship `CREDITS.md`
with the app.

Reference logic you can port (plain JS, no dependencies, with tests):

| File | What it does |
|---|---|
| `tools/asset-pipeline/runtime/compose.mjs` | `drawCalls` / `composeFrame`: villager frame from parts, ordered and recoloured |
| `tools/asset-pipeline/runtime/autotile.mjs` | neighbour mask -> tiles; the 256-entry table is also in `manifest.autotile.table` |
| `tools/asset-pipeline/runtime/terrain.mjs` | `terrainOps`: ground/water grid -> ordered draw ops (layering rules below) |
| `tools/asset-pipeline/runtime/animations.mjs` | animation data (also copied into the manifest) |
| `tools/asset-pipeline/review.mjs` | draws the review images from `assets/` only; a worked example of all of the above |

Run the tests with `node --test tools/asset-pipeline/runtime/`.

## manifest.json, top level

| Key | Contents |
|---|---|
| `schema` | `"agent-village-assets/1"` |
| `tileSize` | 32 |
| `allowedLicences` | licences an image may be used under |
| `characters` | body types, directions, packed sheet layout, game animations, recolour materials |
| `parts` | every villager part, by id |
| `presets` | named looks built from parts |
| `archetypeGaps` | looks that the permissive parts cannot carry, and why |
| `terrain` | the terrain sheet, autotile sets, ground kinds, water bank rules, layer order |
| `autotile` | the 256-entry mask table and its key |
| `features` | trees (by growth stage), stumps, rocks, bushes, flowers, water plants, dam, spring |
| `buildings`, `props`, `effects` | sprites with anchors and footprints; effects are animation strips |
| `themes` | maps the simulation's kinds to art ids (one theme now: `medieval`) |
| `buildNotes` | what the build had to drop or work around (read this) |
| `files` | every image: kind, part, and `credits[]` |

A `credits[]` entry: `{ sources[], authors[], licensesOffered[], usedUnder[], urls[], notes, creditFrom? }`.
`licensesOffered` is everything the authors offer; `usedUnder` is the allowed
option(s) this project relies on.

## Villagers

### Directions and frames

`characters.directions` is `["n", "w", "s", "e"]`; every sheet has one row per
direction in that order. Base frames are 64x64; the character's feet sit at
about y = 61, centred at x = 32.

### Packed sheet (every non-tool layer)

`characters.sheet`: one PNG per layer, `width` 576 x `height` 1792, 64px frames.
Each base animation has 4 rows starting at `row` (in 64px units):

| base | row | frames in the generator's art |
|---|---|---|
| idle | 0 | 2 |
| walk | 4 | 9 (column 0 is standing) |
| sit | 8 | 3 poses |
| jump | 12 | 5 |
| emote | 16 | 3 poses |
| thrust | 20 | 8 (bodies for fishing and watering) |
| slash | 24 | 6 (bodies for hammer, axe, pickaxe) |

A layer's `frames` says how many columns it really has per base animation;
missing bases are absent from `frames` and blank in the PNG.

### Game animations

`characters.animations[name]`:
`{ frameSize, frameMs, loop, poses?, tool?, frames: [{ base, col, toolCol? }] }`.

| name | size | frames | made of |
|---|---|---|---|
| idle | 64 | 3 | idle 0,0,1 |
| walk | 64 | 8 | walk 1-8 |
| sit | 64 | 3 | three alternative sitting poses (pick one) |
| hop | 64 | 6 | jump 0,1,2,3,4,1 |
| emote | 64 | 3 | three poses |
| tool_rod | 128 | 13 | body thrust, fishing rod sheet column = frame index |
| tool_hammer | 128 | 9 | body slash 5,5,4,4,1,0,0,0,0 |
| tool_axe | 128 | 10 | body slash 5,5,4,4,3,1,0,0,0,0 (axe for chopping, pickaxe for rocks) |
| watering | 64 | 7 | thrust 0,1,4,4,4,4,5 with the watering can's own thrust rows |

### Parts

`parts[id]`:

```
{
  category,            // body, shadow, head, face, hair, facial_hair, top, overgarment, back,
                       // waist, legs, feet, arms, headwear, accessory, tool
  name, source,        // source = generator sheet definition it came from
  bodyTypes: ["male", "female"],
  matchBodyColor,      // true for body, heads, noses: their "body" slot follows the skin
  recolor: [{ slot, label, material, base, verified? }],
  actions?: ["tool_rod"],        // tools only: animations the tool is for
  layers: [{
    name, zPos,                  // draw order; zPos < 10 draws behind the body (capes, basket, rod back half)
    behindBody,
    bodyTypes,                   // which body types use this file
    file,                        // PNG path under assets/
    custom?: "tool_rod",         // tool layer: 128px frames in its own sheet, 4 rows n,w,s,e
    frames: { base: count }      // or { tool_rod: 13 } for a tool layer
  }],
  animations: { male: [...], female: [...] },   // game animations where no layer drops out
  authors
}
```

Part ids are `category.name`; fixed-colour parts add the colour (`overgarment.apron.white`).

### Composing a frame

See `compose.mjs` for the exact rules; in short:

1. A look is `{ bodyType, skin, eyes, parts: [{ part, colors?: { slot: ramp } }] }`.
   Include `body.shadow`, `body.human` and a head explicitly. Tools are not
   part of looks: add the tool part for the action (`withTool`).
2. Collect every layer whose `bodyTypes` contains the body type. Sort by
   `zPos` ascending (stable).
3. Frame `i` of animation `A`, direction row `r`, frame size `S`:
   - tool layer (`custom === A.tool`): source `(A.frames[i].toolCol * S, r * S, S, S)` at (0,0)
   - other layer: source `(col * 64, (sheet.animations[base].row + r) * 64, 64, 64)` at
     `((S-64)/2, (S-64)/2)`; skip the layer if `frames[base] <= col`
4. Recolour per part: for each `recolor` slot, replace each colour of
   `materials[material].ramps[base]` with the same index of the chosen ramp
   (match each channel within +-1). Slot material `body` defaults to
   `look.skin`, `eye` to `look.eyes`; any other slot with no colour chosen keeps
   its art colours. Ramps are 6 colours (eye: 3).
   Materials: body (22 ramps), hair (26), cloth (24), eye (8), metal (8), wood (4).

`presets[id]`: `{ name, convincing: true | "partial", missing?, note?, look, incompleteAnimations }`.
`incompleteAnimations` lists animations where one of the preset's parts has no
frames (capes have no sit/hop/emote; the apron has no idle/sit/hop/emote).

## Terrain

One sheet, `world/terrain/terrain_summer.png` (LPC Revised), 32px tiles.
`terrain.sets[id]` = `{ blob: [x, y], inner: [x, y], fills: [[x, y]...], fillWeights?, outside }`
in tile units:

- `blob`: 3x3 tiles of a region's outer corners, edges and centre.
- `inner`: 2x2 tiles whose shared corner is a notch (concave corners).
- `outside`: what the blob shows outside the region (transparent, or a ground baked in).

Sets: `grass`, `sand`, `wet_sand`, `water_grass_bank`, `water_dirt_bank`,
`water_sand_bank`, `deep_water`. `terrain.fills.dirt` and `terrain.fills.sand`
are plain fills.

### Autotile scheme

For a cell in a region, build the 8-bit mask of neighbours in the same region
(`N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128`) and look up
`autotile.table[mask]`:

- `whole: { from: "blob" | "inner" | "fill", x, y }` when one of the set's own
  tiles fits: draw it (x, y relative to the set's `blob` or `inner` origin).
- Otherwise draw `quads` (`nw, ne, sw, se`, 16px each): each names its `type`
  (`fill, inner, v, h, outer`) and its source tile. Take the matching 16px
  quarter of that tile.

`fill` picks from `fills` by a deterministic hash of the cell position
(`cellHash` in `autotile.mjs`), so the map does not flicker on redraw.

### Layer order (`terrain.layers`, implemented in `terrain.mjs`)

1. underlay: a dirt fill on every cell.
2. `sand`: sand cells, plus grass/meadow cells touching sand.
3. `wet_sand`: sand cells next to water (the darker shore).
4. `grass`: grass and meadow cells.
5. decals: meadow wildflowers and stone pebbles, at most one per cell, by hash.
6. water: cells with depth >= 1. Draw the water fill, then the bank tiles; each
   quadrant chooses its bank set from the ground just outside it
   (`terrain.waterBanks`: grass -> grass bank, dirt and stone -> dirt bank,
   sand -> sand bank). A whole tile is used only if all its edge quadrants agree.
7. `deep_water`: depth >= 2 cells whose 8 neighbours are all water.

Water cells count as inside every land region, so land never draws an edge
toward water; the water tile's bank does that. Because water is redrawn from
depth every frame, any shape works, including dams that reroute a stream.

### Ground kinds (`terrain.grounds`, sim kinds in `themes.medieval.ground`)

| kind | how it is drawn |
|---|---|
| grass | grass set over dirt |
| meadow | grass plus wildflower decals (stand-in) |
| dirt | dirt fills |
| sand | sand set (pale) over dirt; wet_sand next to water |
| stone | dirt plus pebble decals (stand-in: no outdoor stone ground exists) |
| dry_bed | sand set (stand-in, not a sim kind: for a renderer that remembers former water) |

## World sprites

`features`, `buildings`, `props`:
`{ file, size, anchor: [ax, ay], sortY, footprint: [[dx, dy]...], kind?, stage?, standIn?, note? }`

- Place the sprite so its pixel `anchor` sits on the bottom-centre of the
  origin tile: `left = tileX*32 + 16 - ax`, `top = tileY*32 + 32 - ay`.
- Depth-sort with villagers by `top + sortY` (villagers by their feet).
- `footprint`: tiles blocked, relative to the origin tile. Buildings use the
  walkable tile in front of the door as origin and list it as `entrance`.
- `standIn`: the sprite is the closest available art, not a real match.
- `shadow.tree`: draw under a tree, unsorted, before the sorted pass.
- `spring` has no sprite: play the `water_ripple` effect on its tile.
- `bridge_ew`: `layers.back` with the ground, then villagers, then `layers.front`.
  It spans 3 tiles east-west, deck bottom on the anchor.
- `fence.*`: one tile each. Horizontal runs are `h_left`, `h_middle`
  (repeated), `h_right`; vertical runs `v_top`, `v_middle`, `v_bottom`; `post`
  stands alone.

`effects[id]`: `{ file, frameSize: [w, h], frames, note }`: horizontal strips.
`*_back` parts go behind an object standing in the water, the others in front.

## Themes

`themes.medieval` maps every sim ground kind and feature kind
(`packages/sim/src/world/kinds.ts`) to art ids; lists mean "choose by cell
hash". A new theme is another entry pointing at other parts and sprites. The
build fails if a theme names something that does not exist.

## Known gaps and stand-ins

- Growth stages: no species has sapling/young/mature art. Saplings are small
  shrubs, young trees a narrow evergreen shrub or a trunkless small pine; marked `standIn`.
- Dam: a cut of the plank bridge deck. Spring: the ripple effect. Berry bush: a
  red rose bush (bare bush = its unflowered version).
- No outdoor stone ground, meadow tile, dry stream bed, town hall,
  construction stages or fallen log. The large brick house stands in for the town hall.
- Where one water edge passes from grass to sand there is a visible join: no
  transition tile exists.
