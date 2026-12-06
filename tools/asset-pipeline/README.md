# Asset pipeline

Builds `assets/` (villager parts, terrain, world sprites, `manifest.json`,
`CREDITS.md`) from local copies of two open art sources, and checks the result.
What the output contains and how to render it: `ASSETS-README.md` (copied to
`assets/README.md`).

## Commands (from the repository root, Node 22.12 or newer)

```sh
# rebuild assets/ (installs pngjs into tools/asset-pipeline the first time)
npm run assets:build -- --generator <path to lpc-generator> --revised <path to lpc-revised>
#   or: LPC_GENERATOR=<path> LPC_REVISED=<path> npm run assets:build

# check assets/ without the sources: licences, authors, URLs, files
npm run assets:check

# reference-logic tests (autotile, compositor, terrain)
node --test tools/asset-pipeline/runtime/

# review images into art-renders/ (reads assets/ only)
node tools/asset-pipeline/review.mjs
```

Sources: the Universal LPC Spritesheet Character Generator repository
(https://github.com/liberatedpixelcup/Universal-LPC-Spritesheet-Character-Generator)
and ElizaWy's LPC Revised (https://github.com/ElizaWy/LPC). The build only
reads their PNG, JSON, CSV and Credits.txt files; it runs none of their code.

## What the build refuses

- any generator part or source file without an attribution-only licence
  option (CC0, OGA-BY, CC-BY); share-alike and GPL never count
- a source file with no credit row (it falls back only to the credit the
  sheet definition gives for the folder holding it, and records that)
- a missing author or source URL, a sheet of an unexpected size, an empty crop,
  an LPC Revised asset with no matching Credits.txt entry
- a preset or theme that names a missing part, ramp or sprite
- per-colour generator parts are recolourable only if recolouring the base
  file reproduces three shipped colours pixel for pixel; otherwise fixed
  colours are imported (see `manifest.buildNotes`)
- a part whose declared recolour ramp never occurs in its art is left out
  and listed in `buildNotes.excludedParts`

## Files

- `build.mjs`: entry point. `check.mjs`: source-free check. `review.mjs`: review images.
- `lib/catalogue.mjs`: which generator parts are imported, with ids and categories.
- `lib/presets.mjs`, `lib/themes.mjs`: named looks; kind-to-art mapping per theme.
- `lib/build-characters.mjs`, `lib/build-world.mjs`: the importers.
- `lib/credits.mjs`: writes `CREDITS.md` grouped by author.
- `runtime/`: dependency-free reference logic for the renderer, with tests.
- `survey.mjs`, `components.mjs`, `inspect.mjs`: dev helpers used to read the
  source sheets (licence/animation coverage, sprite bounding boxes, zoomed crops).
