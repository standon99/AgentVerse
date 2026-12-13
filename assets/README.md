# assets/

Generated art for AgentVerse: layered villager parts, terrain, world
features, buildings, props and effects, app icons, four recorded sounds, plus
`manifest.json` describing all of it. Written for the engineer building the
renderer.

**Do not edit by hand.** Regenerate with `npm run assets:build` (see
`tools/asset-pipeline/README.md`); verify with `npm run assets:check`, which
needs no art sources. Images are either third-party art under CC0, OGA-BY or
CC-BY (used as is, or modified, with the change noted), or art made for this
project with AI assistance, released as CC0 and credited to
"AgentVerse project (made with AI assistance)" so nobody mistakes it for
community art. Sounds are third-party recordings under CC0 or CC-BY. See `CREDITS.md` (by author) and `manifest.files` (per file;
each file also has `origin`: `source`, `derived` or `project`). Ship
`CREDITS.md` with the app.

## App icons

`app-icon/` holds the project-made Windows ICO, macOS ICNS, Linux and window PNG,
and browser favicon. Replace the masters in `tools/asset-pipeline/masters/app-icon/`
and rebuild the assets to change the icon. Keep their original dimensions.

- `icon-16.png` (16 × 16) supplies the smallest Windows and macOS tiles.
- `icon-24.png` (24 × 24) supplies the 24 and 48 pixel Windows tiles.
- `icon-32.png` (32 × 32) supplies the larger Windows tiles, window PNG and favicon.
- `icon-mac-24.png` (24 × 24) supplies the 32 and 64 pixel macOS canvases.
- `icon-mac-32.png` (32 × 32) supplies the 128 through 1024 pixel macOS canvases.

The tile masters use alpha 0 or 255, and the macOS masters are fully opaque.
macOS 26 and later put icons with other silhouettes on a system plate, so the
build scales the full-bleed macOS masters in whole pixels, extends their edge
colours where needed, and clips them to Apple's continuous rounded-square shape.
The 16 pixel macOS icon keeps the tile. The two smallest macOS sizes (`ic04`, `ic05`) are
written in the old ARGB form (`lib/icns-argb.mjs`), as Apple's `iconutil` writes them:
macOS 27 draws a PNG in those slots as noise. The other chunks hold PNGs.

| File | Canvas sizes, masters and scales |
|---|---|
| `icon.ico` | 16 (16 × 1), 24 (24 × 1), 32 (32 × 1), 48 (24 × 2), 64 (32 × 2), 128 (32 × 4), 256 (32 × 8) |
| `icon.png` | 512 (32 × 16) |
| `icon-32.png` | 32 (unchanged master) |

| ICNS chunk | Canvas size | Master | Scale | Shape |
|---|---:|---|---:|---|
| `ic04` (ARGB) | 16 | `icon-16.png` | 1 | Tile |
| `ic05` (ARGB), `ic11` | 32 | `icon-mac-24.png` | 1 | Apple |
| `ic12` | 64 | `icon-mac-24.png` | 2 | Apple |
| `ic07` | 128 | `icon-mac-32.png` | 3 | Apple |
| `ic08`, `ic13` | 256 | `icon-mac-32.png` | 6 | Apple |
| `ic09`, `ic14` | 512 | `icon-mac-32.png` | 13 | Apple |
| `ic10` | 1024 | `icon-mac-32.png` | 26 | Apple |

Reference logic you can port (plain JS, no dependencies, with tests):

| File | What it does |
|---|---|
| `tools/asset-pipeline/runtime/compose.mjs` | `drawCalls` / `composeFrame`: villager frame from parts, ordered and recoloured |
| `tools/asset-pipeline/runtime/autotile.mjs` | corner mask -> tiles (`dualOps`); the 16-entry table is also in `manifest.autotile.dualTable` |
| `tools/asset-pipeline/runtime/terrain.mjs` | `terrainOps`: ground/water grid -> ordered draw ops (layering rules below) |
| `tools/asset-pipeline/runtime/town.mjs` | walls, fences, gates, construction sites from a 4-neighbour mask; bridge pieces from the water around them |
| `tools/asset-pipeline/runtime/pixelgrid.mjs` | palette-index grid <-> RGBA pixels (custom art) |
| `tools/asset-pipeline/runtime/animations.mjs` | animation data (also copied into the manifest) |
| `tools/asset-pipeline/runtime/animals.mjs` | `animalFrame` (frame from animation, direction and time), `animalPlacement`, `animalShadow`, `pickVariant`, `facing`, `stripFrame` (animated props) |
| `tools/asset-pipeline/review.mjs`, `review-town.mjs`, `review-city.mjs` | draw the review images from `assets/` only; worked examples of all of the above |

Run the tests with `node --test tools/asset-pipeline/runtime/ tools/asset-pipeline/lib/`.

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
| `autotile` | the corner-based (dual grid) table and its key; the older cell table under `legacyCellTable` |
| `features` | trees (by growth stage), stumps, rocks, bushes, flowers, water plants, dam, spring, crops, and every town piece (walls, fences, gates, bridge pieces, construction tiles) |
| `buildings`, `props`, `effects` | sprites with anchors and footprints; effects are animation strips |
| `animals` | animal sprite sheets: frame size, anchor, directions, animations, colour variants, ground shadow |
| `connectors` | walls, fences, gates, bridges, dams, construction sites: which piece to draw from the neighbours |
| `growth` | sapling / young / mature sprite per tree family |
| `customArt` | master palette, drawing conventions and worked examples for user-made pieces |
| `themes` | maps the simulation's kinds to art ids (one theme now: `medieval`) |
| `audio` | the recorded sounds: `birds` and `crickets` (`file`, looped) and `pick` and `hammer` (`files`, one blow each); see "Sounds" below |
| `buildNotes` | what the build had to drop or work around (read this) |
| `files` | every image and sound: kind, part, and `credits[]` |

A `credits[]` entry: `{ sources[], authors[], licensesOffered[], usedUnder[], urls[], notes, creditFrom?, title? }`
(`title` names a recording, for its attribution).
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

`characters.actions[name]` says which animation (and tool part) a villager
action uses: sow = `watering` with no tool, harvest = `tool_axe` with no tool,
build = `tool_hammer` with the hammer, chop/mine = `tool_axe` with axe/pickaxe,
fish = `tool_rod`, water = `watering` with the can. The permissive art has no
sowing, harvesting or kneeling animation and the hoe is share-alike only.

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

The main sheet is `world/terrain/terrain_summer.png` (LPC Revised), 32px tiles.
`terrain.sets[id]` = `{ sheet?, blob: [x, y], inner: [x, y], fills: [[x, y]...], fillWeights?, outside }`
in tile units of `sheet` (default `terrain.sheet`):

- `blob`: 3x3 tiles of a region's outer corners, edges and centre.
- `inner`: 2x2 tiles whose shared corner is a notch (concave corners).
- `outside`: what the blob shows outside the region (transparent, or a ground baked in).

Sets: `grass`, `sand`, `wet_sand`, `water_grass_bank`, `water_dirt_bank`,
`water_sand_bank`, `deep_water`, `road` (`world/terrain/road.png`, derived),
`tilled_soil` (`world/terrain/tilled_soil.png`, LPC Revised). `terrain.fills.dirt`
and `terrain.fills.sand` are plain fills.

### Autotile scheme (corner-based, "dual grid")

Tiles are drawn on a grid offset by half a tile. Display tile `(i, j)` has its
top-left at pixel `(i*32 - 16, j*32 - 16)` and its four corners at the centres
of cells NW = `(i-1, j-1)`, NE = `(i, j-1)`, SW = `(i-1, j)`, SE = `(i, j)`.
For one region, build the corner mask (`NW=8, NE=4, SW=2, SE=1`;
`cornerMask` in `autotile.mjs`) and look up `autotile.dualTable[mask]`:

- `null` (mask 0): nothing.
- `{ whole: { from: "blob" | "inner" | "fill", x, y } }`: draw that tile of the
  set (x, y relative to its `blob` or `inner` origin; `fill` picks from `fills`
  by `cellHash`, so the map does not flicker). The set's 13 own tiles cover 14
  of the 16 masks: convex corners and edges from `blob`, notches from `inner`,
  15 = fill.
- `{ quads: { nw, ne, sw, se } }` (the two diagonal masks 6 and 9): take each
  16px quarter from the tile named. This keeps the two cells connected.
  For a set whose outside is transparent (grass), draw diagonals "separate"
  instead (`autotile.separateSaddles`): the two convex corner tiles whole, one
  over the other, so the regions under it (water, sand) stay connected.

Every region boundary falls between cell centres, half on each side, so a
one-cell stream is a ribbon of water and a single cell a small rounded patch.
`dualOps(set, mask, i, j, tile, salt, saddles)` returns the draw ops; a set
may be chosen per quarter (the water banks do this).

### Layer order (`terrain.layers`, implemented in `terrain.mjs`)

1. underlay: per cell, a dirt fill.
2. `sand`: sand cells, bare ground on a sandy shore, grass/meadow cells touching
   sand, and water cells (land never draws an edge toward water). Tiles wholly
   under water are skipped.
3. `wet_sand`: beach cells next to water (and water cells), only on tiles that
   are all sand underneath.
4. water: depth >= 1. One bank set per display tile, from its dry corner cells:
   sand bank if any is sandy, else dirt bank for dirt, stone, road or tilled
   soil, else grass bank (`terrain.waterBanks`).
5. `deep_water`: cells of depth >= 2 whose 8 neighbours all hold water.
6. `grass`: dry grass and meadow cells, over the banks, diagonals "separate".
6a. `road`: dry road cells, cobbles with a 1px kerb over the grass. Road tiles
   are cut by marching squares (road where the blend of the four corners is at
   least one half), so straight edges sit exactly on cell boundaries: a one-cell
   road is a full tile wide, and corners are rounded. A road cell beside water
   stops at the bank; bridges cross the water.
6b. `tilled_soil`: dry tilled cells, furrowed soil over the grass.
7. decals: meadow flowers and stone pebbles, at most one per cell, never on or
   next to water.
8. detail: each ground’s optional `detail` list is painted in order after decals,
   with the same restrictions around water.

Because water is redrawn from depth every frame, any shape works, including
dams that reroute a stream.

### Ground kinds (`terrain.grounds`, sim kinds in `themes.medieval.ground`)

| kind | how it is drawn |
|---|---|
| grass | grass set over dirt with tufts, mottling and scattered clutter |
| meadow | grass detail plus wildflower decals |
| dirt | dirt fills |
| sand | sand set (pale) over dirt; wet_sand next to water |
| stone | dirt plus pebble decals (stand-in: no outdoor stone ground exists) |
| road | cobble set over the grass (derived: LPC dirt fill recoloured to the stone ramp) |
| tilled_soil | furrowed soil set over the grass (LPC Revised `tilled_soil.png`) |
| dry_bed | sand set (stand-in, not a sim kind: for a renderer that remembers former water) |

A `detail` layer has `{ id, perTile, pieces: [{ file, size: [w, h] }] }`.
Each eligible cell gets at most one piece per layer. Independent cell hashes
pick the piece and its offset within the cell. An oversized piece is centred
on any axis where it exceeds the tile. Grass and meadow share the tuft,
mottle and clutter layers.

## World sprites

`features`, `buildings`, `props`:
`{ file, size, anchor: [ax, ay], sortY, footprint: [[dx, dy]...], kind?, stage?, shadow?, standIn?, note? }`

- Place the sprite so its pixel `anchor` sits on the bottom-centre of the
  origin tile: `left = tileX*32 + 16 - ax`, `top = tileY*32 + 32 - ay`.
- Depth-sort with villagers by `top + sortY` (villagers by their feet).
- `footprint`: tiles blocked, relative to the origin tile. Buildings use the
  walkable tile in front of the door as origin and list it as `entrance`.
- `standIn`: the sprite is the closest available art, not a real match.
- A tree’s optional `shadow` names a feature to draw at its own anchor on
  the same tile, before the sorted pass. The theme supplies `shadow.tree`
  by default. The new mature trees use `shadow.tree_large` (96x40).
- `spring` has no sprite: play the `water_ripple` effect on its tile.
- `bridge_ew`: `layers.back` with the ground, then villagers, then `layers.front`.
  It spans 3 tiles east-west, deck bottom on the anchor.
- `fence.*`: one tile each. Horizontal runs are `h_left`, `h_middle`
  (repeated), `h_right`; vertical runs `v_top`, `v_middle`, `v_bottom`; `post`
  stands alone.

`effects[id]`: horizontal strips with `file`, `frameSize: [w, h]`, `frames`
and optional `frameMs` and `note`.
`*_back` parts go behind an object standing in the water, the others in front.
Each ring is 64px wide: `water_ripple` and `water_ripple_back` are 2 frames of 64x32,
`splash` and `splash_back` 6 frames of 64x32 (earlier manifests said 32px frames; that was
wrong). Centre a frame on the point of impact: draw it at `(x - 32, y - 16)`.

- `water_glint` has six 12x6 frames at 200 ms per frame.
- `water_wave` has six 20x5 frames at 240 ms per frame.

- `subagent_ghost` is a project-drawn sheet ghost with four 16x16 frames at 220 ms per frame (`lib/ghost.mjs`).

### Water shimmer

Shimmer appears on empty water tiles with water on at least two sides, so along one-tile rivers too (about one in three gets a glint, one in eight a wave). A tile hash
picks the strip, position, phase and rest between plays. Weather uses the same
hash to thin the shimmer. See `runtime/water-shimmer.mjs` for the reference.

### Building animations

`buildings[id].animations` is optional. Each entry has
`{ id, file, frames, frameSize: [w, h], frameMs, offset: [x, y] }`.
The file is a horizontal strip. Use `animationFrame(animation, timeMs)` and
`animationRect(animation, frameIndex)` from `runtime/building-animations.mjs`
to choose the looping frame and its source rectangle. Draw the base building,
then draw each frame at `(left + x, top + y)` in the building's depth-sort pass.
Offsets are in pixels from the base image's top-left and can be negative.

The workshop's `forge_fire` loops eight opaque 49 × 18 firebox frames at
120 ms per frame, offset by `[15, 88]`. Frame 0 shows a lit furnace in the
still view. Run `node tools/asset-pipeline/review-forge-fire.mjs` to preview it.

The nature set in `world/nature/` adds weighted broadleaf and conifer
variants, a berry bush and its picked form, a stump, and a mossy rock. The
trees and stump anchor at the trunk foot, with a few pixels of root below it.

### Adding art made with an image model

Use `tools/asset-pipeline/convert-generated.mjs` to reduce a PNG or sheet to
the set’s pixel grid and palette. Save the converted masters in
`tools/asset-pipeline/masters/nature/` and list them in `pieces.json` with
their id, file and kind. Trees also list the stage, family and weight.
The optional `theme` field names the theme list to join. Rebuild to copy
the masters and generate their manifest entries and CC0 credits.

## Town pieces

All in `features` (or `buildings`), placed with the anchor rule above.

### Walls, fences, construction sites: 4-neighbour mask

`mask = N*1 + E*2 + S*4 + W*8` for the orthogonal neighbours that link
(`connectionMask` in `town.mjs`). `connectors.<id>.pieces[mask]` is the sprite:
0 = single post, one bit = an end, N+S or E+W = straight run, two adjacent bits =
corner, three = T-junction, 15 = crossing. `connectsTo` lists the kinds that
link: walls link to walls and gates, fences to fences and gates.

- `fence_wood`: posts and rails of LPC Plain Fence A recombined per mask, 32x32,
  anchor `[16, 32]`.
- `wall_stone`: a low stone wall (derived from Brick Wall Block Edging and
  Jagged Stone Walls). 32x56: the cap stands 24px above the ground and the face
  hangs below every south-facing edge, so the image reaches 24px into the tile
  behind. Anchor `[16, 56]`, sortY 55.
- `construction`: three stages (`staked`, `frame`, `nearly_done`) x 16 masks,
  32x80, project-made. Link every tile of one site to the others of the same site
  (`constructionPiece`): each tile draws only its share of the outer stakes,
  posts and beams, so the pieces tile to any rectangle from 1x1 up (4x3 and
  beyond) or any other shape. `construction.pile` (lumber and a crate) goes on
  one tile beside or inside the site.

The dam connector uses runtime/dam.mjs to choose a piece along the dam's row
or column. The group links tiles from the same run. A lone tile uses the weir
piece. Spillways and weirs have four frames at 160 ms per frame. Row pieces
are 32x48 px and column pieces are 32x32 px per frame. The row face overhangs
the south edge of the tile. The sort line sits just behind the walkway centre.


### Gates

`gatePiece`: east-west (`ew_*`) when a wall or fence is beside it west or east,
else north-south (`ns_*`); `*_wall` when one of those neighbours is a wall, else
`*_fence`. All gates are passable (`footprint: []`); walls and fences on either
side link to them.

### Bridges

`bridgePieces(connector, isBridge, isWater, x, y)` for each bridge cell (a
bridge stands on water tiles):

- Orientation: east-west when the water continues north and south of the cell
  (a north-south stream), north-south when it continues west and east; a lake
  cell follows its bridge neighbours.
- East-west: `ew_mid` on every bridge cell; `ew_end_w` / `ew_end_e` on the bank
  tile west / east of the run. Each has a `back` layer (deck and far rail: draw
  with the ground, before villagers) and a `front` layer (near rail and the
  deck's side face: depth-sort with villagers by its sortY). Over a one-tile
  stream this is end, middle, end; wider water repeats the middle. Pieces are
  32 x 49, anchor [16, 43]: the walking deck is exactly 32px high and lands on
  the road tile's own row, with the far rail up to 11px above it and the side
  face 6px below. A landing covers the half of its bank tile beside the water.
- North-south: `ns_mid` on every bridge cell, `ns_end_n` on the bank tile north
  of the run, `ns_end_s` south. Side rails only, all `deck` layer. Pieces are
  42 x 32, anchor [21, 32]: the deck is exactly 32px wide on the road tile's own
  column, with a 5px rail outside it on each side. Landings cover the half of
  the bank tile beside the water.
- `runtime/bridge.test.mjs` renders a one-tile road over 1, 2 and 3 tiles of
  water and checks every deck band against the road band.

Pieces come back as `{ id, dx, dy, layer }`, anchored on tile `(x+dx, y+dy)`.

### Crops, trees, buildings

- `crop.seedling`, `crop.growing`, `crop.ripe`: one tile each, drawn on tilled soil.
- Growth: `growth.round` and `growth.pine` give sapling, young and mature
  sprites. Theme lists for `sapling`, `young_tree` and `tree` have the same
  length and order (`themes.medieval.growthFamilies`): pick the index once per
  tile so a growing tree keeps its species.
- Buildings with a fixed footprint (`hut` 2x2, `storehouse` 3x2, `well` 1x1,
  `market_stall` 2x1, `town_hall` 4x3) have `footprintSize`, `footprint` relative
  to the bottom-left footprint tile (the origin), `anchor` = `[16, row of the
  footprint's bottom edge]`, `door` (pixel) and `entrance` tiles. The town hall's
  steps hang 16px below its footprint.

## City pieces

Buildings (`buildings`, placed like the town buildings: anchor on the bottom-centre of the
front-left footprint tile, `footprint` relative to it, `door` in pixels, `entrance` tiles in
front of the door, `sortY` = the footprint's front edge):

| id | footprint | made of |
|---|---|---|
| `shop` | 3x2 | pale blue siding, blue-grey hipped roof, widened lit display window with produce, striped awning (white and red awning canvas), potion sign board, basket |
| `tavern` | 3x3 | stone ground floor, jettied timber-framed upper floor and gable (plaster and LPC timber), dark gable roof, red chimney, lit windows, "INN" hanging sign on an iron bracket |
| `hut` | 2x2 | brown shingled rubble-stone cottage, shutter, plank door, step and smoking stone chimney |
| `cottage` | 3x2 | straw thatch, warm rubble stone, flower boxes and smoking stone chimney |
| `house` | 3x2 | slate gable, stone ground floor, jettied timber and plaster upper floor, door lantern |
| `courtyard_house` | 4x3 | flat sand-coloured roofs, whitewashed wings, paved courtyard and south gateway |
| `townhouse` | 2x2 | two storeys of red brick, steep red gable, lit gable window, flower box, blue door |
| `workshop` | 3x2 | open-fronted smithy: roof on posts, shaded back wall, furnace with burning logs, anvil, tools on the wall, stone chimney with smoke |
| `watchtower` | 2x2 | blue-grey stone tower with a corbelled, crenellated parapet, arrow slits, a lit window, arched door, blue flag |
| `stone_keep` | 4x4 | donjon with a roof hut and flag behind a crenellated curtain wall between two corner towers; arched gate (downscaled LPC arched doors), torches, red banners |
| `quarry` | 2x2 | grey rock with cut benches, dressed blocks, rubble and a timber hoist; `workFrom` says where the miner stands |
| `mine` | 2x2 | 64×64 open stone pit with a timber-braced far wall, descending ladder, ore cart on southbound rails and a low spoil heap. Anchor `[16, 64]`, sort row `63`, door `[36, 64]`. |

The mine master is listed in `tools/asset-pipeline/masters/town/pieces.json`.
It was made for AgentVerse with an image model, reduced to the set's pixel grid and palette, and released under CC0.
From the repository root, convert the original and bottom-align the result in the 64×64 tile canvas:

```powershell
node tools/asset-pipeline/convert-generated.mjs art-renders/mine-original.png tools/asset-pipeline/masters/town/mine.png --block 18 --outline '#2b2511' --loose
node --input-type=module -e "import {Img} from './tools/asset-pipeline/lib/img.mjs'; const file = process.argv[1]; const mine = Img.load(file); const canvas = new Img(64, 64); canvas.drawAll(mine, 0, 64 - mine.h); canvas.save(file)" tools/asset-pipeline/masters/town/mine.png
```

After building, run `node tools/asset-pipeline/review-mine.mjs` to write
`art-renders/mine.png` with the mine, a villager, the previous mine, and a hut at 6× on grass.

The four home sprites are assembled from credited LPC Revised art in `lib/build-homes.mjs`.
Run `node tools/asset-pipeline/review-homes.mjs` for the 2× and 4× grass comparison, including the archived hut.

`tavern` and `townhouse` roofs overhang their footprint by 4px each side, so their anchor is
`[20, ...]` (the image starts 4px left of the footprint).

Props (`props`): `fountain` (2x2, a strip of 3 frames: `frames`, `frameSize`, `frameMs`; use
`stripFrame`), `statue` (1x1), `bench` (1x1; `seat` says how to sit a villager on it),
`signpost` (1x1), `hay_bale` (1x1), `cart` and `wagon` (2x1, drawn facing east; mirror the
image for west and keep the same left edge: the footprint does not move), `rowboat` (2x1,
`placeOn: water`, its foam ring is the waterline, bow east; mirror for west).

The six 1x1 yard and field props are `barrel`, `crate`, `sacks`, `woodpile`,
`flower_planter` and `scarecrow`. They are AgentVerse project art drawn in
`lib/build-props.mjs` on the master palette. Each is anchored at the centre of
its tile's front edge. The scarecrow rises above its tile. Run
`node tools/asset-pipeline/review-props.mjs` for the comparison and village scene
in `art-renders/props.png`.

## Animals (`animals`)

`animals[id]` for `chicken`, `duck`, `cat`, `dog`, `sheep`, `cow`:

```
{
  frameSize: [w, h], anchor: [ax, ay], sortY,   // anchor = the ground point under the animal
  directions: ['n', 'w', 's', 'e'],             // one row per direction, in this order
  columns,                                      // frames per row
  animations: { walk: { columns: [0,1,2,3], frameMs, loop }, idle: {...}, graze: {...},
                swim?: {...}, dabble?: {...} }, // duck only: swim and dabble
  grazeShows,                                   // what the graze pose is for this animal
  variants: { <name>: { file, ramps } }, defaultVariant,
  shadow: { file, frameSize, anchor, rows }     // one shadow frame per direction
}
```

| id | frame | anchor | variants | graze shows |
|---|---|---|---|---|
| chicken | 24x24 | 12, 21 | white, brown | pecking (alternate graze and idle 0 to peck) |
| duck | 24x24 | 12, 20 | white, mallard | preening; plus `swim` (2) and `dabble` (1) on water |
| cat | 32x28 | 16, 24 | ginger, black, grey | sitting, tail round the paws |
| dog | 32x32 | 16, 28 | brown, collie, golden | sniffing the ground |
| sheep | 40x36 | 20, 32 | cream, dark | grazing |
| cow | 64x52 | 32, 47 | holstein, brown | grazing |

Columns: walk 0-3, idle 4-5, graze 6 (duck: swim 7-8, dabble 9). Suggested frame times are in
`frameMs` (walk 110-200 ms, idle 650 ms). Animals move between tiles freely: place the anchor
on the ground point (`animalPlacement`), depth-sort by that point's y with villagers, and
draw the shadow (`animalShadow`, translucent like the villager shadow) before the sorted pass.
Swimming ducks have no shadow; their sheet already has the wake. `variants[v].ramps` lists each
material's colours (all from the Liberated Palette) for anyone recolouring further;
`themes.medieval.animals` lists the variants to choose from (`pickVariant` by animal id).
The animals are project-made: modelled as a few ellipsoids per animal and ray-cast with the
LPC three-quarter view, shading quantised to 4-step palette ramps, inner lines and a 1px
selective outline (`lib/animal-models.mjs`, `lib/animal-render.mjs`).

## Character props: the book (`characters.props.book`)

The `read` action is the `sit` animation with an open book drawn over the villager:
`characters/props/book.sit.png` has the sit layout (3 columns = sit poses 0, 1, 2; 4 rows =
n, w, s, e; 64x64). Draw the frame for the villager's pose and direction at the villager
frame's top-left, after every villager layer. It is an overlay, not a part (no recolour). Seen
from the north a held book would be hidden, so there it lies open on the ground (poses 0, 1)
or on the bench (pose 2). Pose 1 (cross-legged) suits reading under a tree, pose 2 a bench.

`characters.actions` also names the animation for `sit_bench` (sit pose 2), `watch_water`
(idle), `draw_water` (watering, no tool), `browse_market` (emote), `tend_animals` (watering,
no tool) and `admire` (emote); `mine` is the pickaxe with the `tool_axe` swing.

## Custom art kit (`customArt`)

For pieces users draw in the app (pixel editor, imported pictures, or a
language model writing a palette-index grid):

- `palette`: `{ transparentIndex: 0, colours: [null, '#rrggbb', ...], ramps, order }`,
  45 colours measured from the LPC Revised environment art. Ramps (dark to
  light): outline, grass, foliage, wood, stone, brick, roof, roof_red, water,
  sand, soil, metal, cloth_warm, cloth_cool, highlight. Each ramp lists its
  palette `indices`; LPC shares colours between materials, so an index can be
  in more than one ramp.
- `conventions`: tile size 32; light from the upper left; 1px outline in the
  darkest outline colour around the silhouette, inner edges one ramp step darker
  than the fill; no anti-aliasing or partial alpha; how far tall things reach
  into the tiles behind; anchor and sort line; and `canvas["WxH"]` for every
  footprint from 1x1 to 4x4 (`width`, `flatHeight`, `height`, `tallHeight`).
- `examples`: flag on a pole (1x1), signpost (1x1), stone tower (2x2), market
  cart (2x1). Each is a PNG and a grid JSON
  (`custom-art/examples/<id>.json`: `{ width, height, transparentIndex, anchor,
  sortY, footprint, rows: [[index, ...], ...] }`).
- `runtime/pixelgrid.mjs`: `gridToRgba(grid, palette)` and
  `rgbaToGrid(image, palette, { nearest })`, with tests.

## Sounds (`audio`)

Four recordings from OpenGameArt, listed in
`tools/asset-pipeline/audio/sources.json` and credited in `CREDITS.md` under
"Sounds". Each has `files` entries of kind `audio`.

| Sound | Files | What |
|---|---|---|
| `birds` | `audio/birds.mp3` (`file`) | "Ambient Bird Sounds" by isaiah658, CC0, converted from Ogg Vorbis to a stereo MP3 at 160 kbit/s and 48 kHz (it runs a little longer than the recording because the encoder pads it); loop it |
| `crickets` | `audio/crickets.mp3` (`file`) | "Crickets Ambient Noise - loopable" by Wolfgang_, CC0, copied unchanged; loop it |
| `pick` | `audio/pick.1.wav` to `audio/pick.3.wav` (`files`) | "Mining Pick" by spookymodem, CC-BY 3.0: the first three blows, cut by `lib/wav.mjs` and mixed to mono (16 bit PCM at 44.1 kHz, 10 ms before each blow to 0.7 s after, 5 ms fade in, 60 ms fade out) |
| `hammer` | `audio/hammer.1.wav`, `audio/hammer.2.wav` (`files`) | "100 CC0 metal and wood SFX" by rubberduck, CC0: two single hammer hits on wood, converted from Ogg Vorbis to 16 bit PCM WAV (stereo, 48 kHz, 0.3 s and 0.2 s) with nothing added before the blow |

The birds and the hammer blows are recorded as Ogg Vorbis, which iOS cannot decode, so
`tools/asset-pipeline/lib/vorbis.mjs` and `mp3.mjs` convert them on every build; the `.ogg`
recordings stay in `tools/asset-pipeline/audio/` as the sources. Load them with `fetch` and `AudioContext.decodeAudioData` (the app's
Content-Security-Policy has no `media-src`, so not with an `<audio>` element).
Rain and the axe chop are synthesised in the renderer and have no files.

## Themes

`themes.medieval` maps every sim ground kind and feature kind
(`packages/sim/src/world/kinds.ts`) to art ids; lists mean "choose by cell
hash". A new theme is another entry pointing at other parts and sprites. The
build fails if a theme names something that does not exist.

## Known gaps and stand-ins

- Young trees are the mature round tree and pine downscaled (derived), not
  hand-drawn growth art. The older shrub stand-ins (`tree.sapling`,
  `tree.young_cypress`, ...) remain in `features` but the theme no longer uses them.
- Spring: the ripple effect. Berry bush: a
  red rose bush (bare bush = its unflowered version).
- No outdoor stone ground, meadow tile, dry stream bed or fallen log in the
  sources. The town hall and construction stages are project-made or assembled.
- Where one water edge passes from grass to sand there is a visible join: no
  transition tile exists.
