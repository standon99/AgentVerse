// Villager definitions built from Universal LPC Generator parts.
// Each villager: body type, skin ramp, list of parts with palette ramps.
// Only parts whose credits offer CC0 / OGA-BY / CC-BY are used; the
// generator wrapper throws if a part's licence options do not allow that.
import fs from 'node:fs';
import path from 'node:path';
import { composeFrame } from './generator.mjs';
import { Img } from './img.mjs';

const P = {
  body: 'body/body.json',
  shadow: 'body/shadow.json',
  headMale: 'head/heads/human/heads_human_male.json',
  headFemale: 'head/heads/human/heads_human_female.json',
  headMaleElderly: 'head/heads/human/heads_human_male_elderly.json',
  headFemaleSmall: 'head/heads/human/heads_human_female_small.json',
  headMaleSmall: 'head/heads/human/heads_human_male_small.json',
  headChild: 'head/heads/human/heads_human_child.json',
  browsThin: 'head/eyebrows/eyebrows_thin.json',
  browsThick: 'head/eyebrows/eyebrows_thick.json',
  hairNatural: 'hair/afro/hair_natural.json',
  hairBob: 'hair/bob/hair_bob.json',
  hairParted3: 'hair/short/hair_parted3.json',
  hairBraid: 'hair/braids/hair_braid.json',
  hairLong: 'hair/long/hair_long_straight.json',
  hairTopknotShort: 'hair/braids/hair_topknot_short.json',
  hairMessyChild: 'hair/short/hair_messy.json',
  hairPartedSideBangs: 'hair/short/hair_parted_side_bangs.json',
  hairSwoopSide: 'hair/short/hair_swoop_side.json',
  hairPonytail: 'hair/braids/hair_relm_ponytail.json',
  hairJewfro: 'hair/curly/hair_jewfro.json',
  hairWavyChild: 'hair/long/hair_wavy_child.json',
  beardTrimmed: 'hair/beards/beards_trimmed.json',
  longsleeve2: 'torso/shirts/longsleeve/torso_clothes_longsleeve2.json',
  tshirt: 'torso/shirts/shortsleeve/torso_clothes_tshirt.json',
  cardigan: 'torso/shirts/longsleeve/torso_clothes_longsleeve2_cardigan.json',
  overalls: 'torso/aprons/torso_aprons_overalls.json',
  suspenders: 'torso/aprons/torso_aprons_suspenders.json',
  apron: 'torso/aprons/torso_aprons_apron.json',
  childShirt: 'torso/shirts/torso_clothes_child_shirt.json',
  skirt: 'legs/skirts/legs_skirts_plain.json',
  shorts: 'legs/shorts/legs_shorts.json',
  pants: 'legs/pants/legs_pants.json',
  cuffed: 'legs/pants/legs_cuffed.json',
  childPants: 'legs/pants/legs_childpants.json',
  childSkirt: 'legs/skirts/legs_childskirts.json',
  boots: 'feet/boots/feet_boots_revised.json',
  shoes: 'feet/shoes/feet_shoes_revised.json',
  kerchief: 'headwear/coverings/headbands/hat_headband_kerchief.json',
  bandana: 'headwear/coverings/bandana/hat_bandana.json',
  rod: 'tools/tool_rod.json',
  hammer: 'tools/tool_hammer.json',
};

// role -> pose: which animation/direction/frame shows the role in the scene.
//   fisher: tool_rod facing north (towards the pond), frame 5 (line cast)
//   hammerer: tool_hammer facing west, frame 2 (hammer raised)
//   walker: walk facing east, frame 2
//   idle: idle facing south
//   speaker: idle facing south
export const POSES = {
  fisher: { anim: 'tool_rod', dir: 'n', col: 6 },
  hammerer: { anim: 'tool_hammer', dir: 'w', col: 2 },
  walker: { anim: 'walk', dir: 'e', col: 2 },
  walkerW: { anim: 'walk', dir: 'w', col: 5 },
  idle: { anim: 'idle', dir: 'w', col: 0 },
  idleS: { anim: 'idle', dir: 's', col: 0 },
  speaker: { anim: 'idle', dir: 's', col: 0 },
};

// Style B: adult villagers.
export const CAST_B = [
  {
    id: 'fisher', body: 'male', skin: 'bronze', role: 'fisher',
    parts: [['headMale', { color_1: 'bronze', color_2: 'brown' }], ['browsThick', 'black'], ['hairNatural', 'black'],
      ['longsleeve2', 'teal'], ['cuffed', 'walnut'], ['boots', 'brown'], ['rod', { color_1: 'tan', color_2: 'oak', color_3: 'iron' }]],
  },
  {
    id: 'smith', body: 'female', skin: 'light', role: 'hammerer',
    parts: [['headFemale', { color_1: 'light', color_2: 'green' }], ['browsThin', 'ginger'], ['hairBob', 'ginger'],
      ['tshirt', 'white'], ['pants', 'slate'], ['boots', 'black'], ['apron', null, 'leather'], ['hammer', { color_1: 'iron', color_2: 'walnut' }]],
  },
  {
    id: 'walker', body: 'male', skin: 'olive', role: 'walker',
    parts: [['headMale', { color_1: 'olive', color_2: 'gray' }], ['browsThin', 'dark_brown'], ['hairParted3', 'dark_brown'],
      ['tshirt', 'forest'], ['shorts', 'tan'], ['shoes', 'brown'], ['bandana', 'red']],
  },
  {
    id: 'idler', body: 'female', skin: 'brown', role: 'idle',
    parts: [['headFemale', { color_1: 'brown', color_2: 'brown' }], ['browsThin', 'black'], ['hairBraid', 'raven'],
      ['cardigan', 'lavender'], ['skirt', 'navy'], ['shoes', 'black']],
  },
  {
    id: 'speaker', body: 'male', skin: 'light', role: 'speaker',
    parts: [['headMaleElderly', { color_1: 'light', color_2: 'blue' }], ['browsThick', 'white'], ['hairParted3', 'white'], ['beardTrimmed', 'white'],
      ['longsleeve2', 'white'], ['suspenders', null, 'maroon'], ['pants', 'charcoal'], ['shoes', 'black']],
  },
  {
    id: 'gardener', body: 'female', skin: 'amber', role: 'idle',
    parts: [['headFemale', { color_1: 'amber', color_2: 'gray' }], ['browsThin', 'chestnut'], ['hairLong', 'chestnut'],
      ['longsleeve2', 'yellow'], ['overalls', null, 'blue'], ['boots', 'brown'], ['kerchief', 'rose']],
  },
];

// Style C: small folk. Child bodies have no tool animations and almost no
// clothing outside the walk cycle, so the two workers are teens.
export const CAST_C = [
  {
    id: 'fisher', body: 'teen', skin: 'taupe', role: 'fisher',
    parts: [['headMaleSmall', { color_1: 'taupe', color_2: 'brown' }], ['browsThin', 'black'], ['hairJewfro', 'black'],
      ['tshirt', 'orange'], ['cuffed', 'brown'], ['boots', 'brown'], ['rod', { color_1: 'tan', color_2: 'oak', color_3: 'iron' }]],
  },
  {
    id: 'smith', body: 'teen', skin: 'light', role: 'hammerer',
    parts: [['headFemaleSmall', { color_1: 'light', color_2: 'green' }], ['browsThin', 'carrot'], ['hairPonytail', 'carrot'],
      ['longsleeve2', 'white'], ['pants', 'walnut'], ['boots', 'black'], ['apron', null, 'leather'], ['hammer', { color_1: 'iron', color_2: 'walnut' }]],
  },
  {
    id: 'walker', body: 'child', skin: 'olive', role: 'walker',
    parts: [['headChild', { color_1: 'olive', color_2: 'brown' }], ['hairPartedSideBangs', 'dark_brown'],
      ['childShirt', null, 'green'], ['childPants', null, 'brown']],
  },
  {
    id: 'idler', body: 'child', skin: 'brown', role: 'idle',
    parts: [['headChild', { color_1: 'brown', color_2: 'brown' }], ['hairTopknotShort', 'black'],
      ['childShirt', null, 'red'], ['childSkirt', null, 'blue']],
  },
  {
    id: 'speaker', body: 'child', skin: 'light', role: 'speaker',
    parts: [['headChild', { color_1: 'light', color_2: 'blue' }], ['hairWavyChild', 'blonde'],
      ['childShirt', null, 'white'], ['childPants', null, 'darkblue']],
  },
  {
    id: 'kid', body: 'child', skin: 'amber', role: 'idle',
    parts: [['headChild', { color_1: 'amber', color_2: 'gray' }], ['hairSwoopSide', 'red'],
      ['childShirt', null, 'lavender'], ['childPants', null, 'maroon']],
  },
];

function hasAnim(def, anim) {
  const list = def.animations || ['spellcast', 'thrust', 'walk', 'slash', 'shoot', 'hurt', 'watering'];
  return list.includes(anim);
}

// Resolve parts and render one frame. If some non-tool part lacks the pose's
// animation (child clothes only have walk), the whole character falls back
// to walk frame 0 so every layer comes from the same frame.
export function renderGenVillager(gen, v, pose, { shadow = true } = {}) {
  const parts = [];
  if (shadow) parts.push({ def: gen.def(P.shadow), colors: null });
  parts.push({ def: gen.def(P.body), colors: v.skin === 'light' ? null : v.skin });
  for (const [key, colors, variant] of v.parts) {
    parts.push({ def: gen.def(P[key]), colors: colors || null, variant });
  }
  let { anim, dir, col } = pose;
  const isTool = anim.startsWith('tool_');
  const missing = parts.filter((p) => !p.def.__file.startsWith('tools/') && !hasAnim(p.def, isTool ? (anim === 'tool_rod' ? 'thrust' : 'slash') : anim)
    && !fs.existsSync(gen.spriteFile(firstLayerPath(p.def, v.body), anim, p.variant)));
  if (missing.length && !isTool) {
    anim = 'walk';
    col = 0;
  } else if (missing.length) {
    throw new Error(`${v.id}: parts lack ${anim}: ${missing.map((m) => m.def.name).join(', ')}`);
  }
  // drop tool parts unless the pose is that tool's animation
  const use = parts.filter((p) => !p.def.__file.startsWith('tools/') || (p.def.animations || []).includes(anim));
  return composeFrame(gen, v.body, use, anim, dir, col);
}

function firstLayerPath(def, body) {
  for (const k of Object.keys(def)) if (k.startsWith('layer_') && def[k][body]) return def[k][body];
  return '';
}

export { P as GEN_PARTS };
