// Style A villagers built only from LPC Revised character layers.
// LPC Revised has idle, walk, run, jump, climb, sit, emotes, 1h combat and a
// "Legacy - Swing"; it has no fishing and no tool animation, and no tools.
import { composeRevised } from './revised.mjs';

const M = 'Clothing/Masculine, Thin';
const F = 'Clothing/Feminine, Thin';
const BODY_M = 'Body/Body 02 - Masculine, Thin';
const BODY_F = 'Body/Body 01 - Feminine, Thin';
const HEAD_M = 'Head/Head 02 - Masculine';
const HEAD_F = 'Head/Head 01 - Feminine';
const HEAD_OLD = 'Head/Head 03 - Elderly';
const EYES = 'Head/Head Overlay - Eyes';

export const CAST_A = [
  {
    id: 'fisher', role: 'fisher',
    layers: [[BODY_M, 'Bronze'], [`${M}/Feet/Shoes 02 - Boots`, 'Brown'], [`${M}/Legs/Pants 04 - Cuffed Pants`, 'Coffee'],
      [`${M}/Torso/Shirt 01 - Longsleeve Shirt`, 'Teal'], [HEAD_M, 'Bronze'], [EYES, 'Brown'], ['Hair/Short 05 - Natural', 'Black']],
  },
  {
    id: 'smith', role: 'hammerer',
    // only items that have a "Legacy - Swing" sheet (boots, overalls, suspenders do not)
    layers: [[BODY_F, 'Porcelain'], [`${F}/Feet/Shoes 01 - Shoes`, 'Black'], [`${F}/Legs/Pants 04 - Cuffed Pants`, 'Charcoal'],
      [`${F}/Torso/Shirt 08 - Buttoned T-shirt`, 'Linen'],
      [HEAD_F, 'Porcelain'], [EYES, 'Green'], ['Hair/Medium 07 - Bob, Side Part', 'Orange']],
  },
  {
    id: 'walker', role: 'walker',
    layers: [[BODY_M, 'Tan'], [`${M}/Feet/Shoes 01 - Shoes`, 'Brown'], [`${M}/Legs/Shorts 01 - Shorts`, 'Tan'],
      [`${M}/Torso/Shirt 04 - T-shirt`, 'Forest'], [HEAD_M, 'Tan'], [EYES, 'Gray'], ['Hair/Short 02 - Parted', 'Chestnut']],
  },
  {
    id: 'idler', role: 'idle',
    layers: [[BODY_F, 'Coffee'], [`${F}/Feet/Shoes 01 - Shoes`, 'Black'], [`${F}/Legs/Pants 02 - Leggings`, 'Navy'],
      [`${F}/Torso/Shirt 06 - Scoop T-shirt`, 'Lavender'], [`${F}/Torso 2/Sweater 01 - Cardigan`, 'Plum'],
      [HEAD_F, 'Coffee'], [EYES, 'Brown'], ['Hair/Medium 06 - Dreadlocks', 'Raven']],
  },
  {
    id: 'speaker', role: 'speaker',
    layers: [[BODY_M, 'Ivory'], [`${M}/Feet/Shoes 01 - Shoes`, 'Black'], [`${M}/Legs/Pants 03 - Pants`, 'Charcoal'],
      [`${M}/Torso/Shirt 07 - Buttoned Longsleeve Shirt`, 'White'], [`${M}/Torso 2/Accessory 01 - Suspenders`, 'Wine'],
      [HEAD_OLD, 'Ivory'], [EYES, 'Blue'], ['Hair/Facial Hair 07 - Medium Beard', 'White'], ['Hair/Short 06 - Balding', 'White']],
  },
  {
    id: 'gardener', role: 'idle',
    layers: [[BODY_F, 'Honey'], [`${F}/Feet/Socks 02 - High Socks`, 'White'], [`${F}/Feet/Shoes 01 - Shoes`, 'Brown'],
      [`${F}/Legs/Pants 05 - Overalls`, 'Denim'], [`${F}/Torso/Shirt 09 - Polo`, 'Yellow'],
      [HEAD_F, 'Honey'], [EYES, 'Gray'], ['Hair/Medium 04 - Bangs & Bun', 'Chestnut']],
  },
];

// role -> LPC Revised pose (no fishing / tool animations exist):
export const POSES_A = {
  fisher: { anim: 'Sitting', dir: 'n', col: 0 },
  hammerer: { anim: 'Legacy - Swing', dir: 'w', col: 3 },
  walker: { anim: 'Walk', dir: 'e', col: 2 },
  idle: { anim: 'Idle', dir: 'w', col: 0 },
  idleS: { anim: 'Idle', dir: 's', col: 0 },
  speaker: { anim: 'Idle', dir: 's', col: 0 },
};

export function renderRevisedVillager(rv, v, pose) {
  return composeRevised(rv, v.layers, pose.anim, pose.dir, pose.col);
}
