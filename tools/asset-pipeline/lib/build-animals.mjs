// Animals: project-made sprite sheets (see lib/animal-models.mjs and lib/animal-render.mjs).
// One PNG per animal and colour variant: rows = directions n, w, s, e; columns = the frames of
// every animation in order (walk 4, idle 2, graze 1, then swim 2 and dabble 1 for the duck).
// A shadow strip per animal: one frame per direction, same frame size and anchor.
import path from 'node:path';
import { Img } from './img.mjs';
import { renderAnimal, renderShadow } from './animal-render.mjs';
import { ANIMALS } from './animal-models.mjs';
import { CRITTERS } from './build-critters.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';
import { rgbHex } from './pixel.mjs';

export const ANIMAL_DIRECTIONS = ['n', 'w', 's', 'e'];

export function animalColumns(def) {
  const cols = {};
  let c = 0;
  for (const [name, a] of Object.entries(def.animations)) { cols[name] = Array.from({ length: a.frames }, (_, k) => c + k); c += a.frames; }
  return { cols, count: c };
}

export function renderAnimalSheet(def, variant) {
  const { cols, count } = animalColumns(def);
  const f = def.frame;
  const sheet = new Img(count * f.w, ANIMAL_DIRECTIONS.length * f.h);
  const { opts = {}, ...mats } = variant;
  ANIMAL_DIRECTIONS.forEach((dir, row) => {
    for (const [anim, list] of Object.entries(cols)) list.forEach((col, i) => {
      const img = def.drawFrame ? def.drawFrame(anim, i, dir, f) :
        renderAnimal({ frontScale: def.frontScale, ...def.model(anim, i, opts) }, mats, dir, f);
      if (img.isEmpty(0, 0, img.w, img.h)) throw new Error(`${def.name} ${anim} ${dir} ${i}: empty frame`);
      sheet.drawAll(img, col * f.w, row * f.h);
    });
  });
  return sheet;
}

export function renderShadowStrip(def) {
  const f = def.frame;
  const strip = new Img(f.w, ANIMAL_DIRECTIONS.length * f.h);
  ANIMAL_DIRECTIONS.forEach((dir, row) => strip.drawAll(renderShadow(def.shadow, dir, f, def.frontScale), 0, row * f.h));
  return strip;
}

export function buildAnimals(outDir, files) {
  const animals = {};
  const credit = (what, source) => [{ ...PROJECT_CREDIT, sources: [`drawn in code: tools/asset-pipeline/lib/${source} (${what}); colours chosen from the Liberated Palette (LPC)`] }];
  for (const [id, def] of Object.entries({ ...ANIMALS, ...CRITTERS })) {
    const source = def.drawFrame ? 'build-critters.mjs' : 'animal-models.mjs';
    const { cols, count } = animalColumns(def);
    const variants = {};
    for (const [vid, v] of Object.entries(def.variants)) {
      const rel = `world/animals/${id}.${vid}.png`;
      const sheet = renderAnimalSheet(def, v);
      sheet.save(path.join(outDir, rel));
      files[rel] = { kind: 'animal', origin: 'project', credits: credit(`${id}, ${vid}`, source) };
      const { opts, ...mats } = v;
      void opts;
      variants[vid] = {
        file: rel,
        ramps: Object.fromEntries(Object.entries(mats).map(([m, r]) => [m, { outline: rgbHex(r.ol), colours: r.c.map(rgbHex) }])),
      };
    }
    const shadowRel = `world/animals/${id}.shadow.png`;
    renderShadowStrip(def).save(path.join(outDir, shadowRel));
    files[shadowRel] = { kind: 'animal-shadow', origin: 'project', credits: credit(`${id} ground shadow`, source) };
    const f = def.frame;
    animals[id] = {
      name: def.name,
      origin: 'project',
      frameSize: [f.w, f.h],
      anchor: [f.ax, f.ay],
      sortY: f.ay,
      directions: ANIMAL_DIRECTIONS,
      columns: count,
      animations: Object.fromEntries(Object.entries(def.animations).map(([a, m]) => [a, { columns: cols[a], frameMs: m.frameMs, loop: m.loop }])),
      grazeShows: def.graze,
      variants,
      defaultVariant: Object.keys(variants)[0],
      shadow: { file: shadowRel, frameSize: [f.w, f.h], anchor: [f.ax, f.ay], rows: ANIMAL_DIRECTIONS, note: 'one frame per direction row; draw under the animal, unsorted, before the depth-sorted pass (translucent, like the villager shadow)' },
      footprint: [],
    };
    if (id === 'duck') animals[id].swimming = { animations: ['swim', 'dabble'], note: 'drawn with the body on the water line and a wake ring; place the anchor on a water tile; no ground shadow on water' };
  }
  return animals;
}
