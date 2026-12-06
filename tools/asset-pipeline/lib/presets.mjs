// Named looks, built only from imported parts. The build validates every part
// id, body type and ramp, and records which animations lose a layer.
// colors: { slot: ramp }. Body-material slots follow `skin`, eye slots `eyes`.
const c = (ramp) => ({ color_1: ramp });
const base = (head = 'head.male') => [{ part: 'body.shadow' }, { part: 'body.human' }, { part: head }];

export const PRESETS = {
  knight: {
    name: 'Knight', convincing: true,
    look: { bodyType: 'male', skin: 'light', eyes: 'blue', parts: [
      ...base(), { part: 'face.eyebrows_thick', colors: c('dark_brown') },
      { part: 'top.chainmail', colors: c('iron') }, { part: 'top.armour_plate', colors: c('steel') },
      { part: 'arms.armour', colors: c('steel') }, { part: 'legs.armour', colors: c('steel') }, { part: 'feet.armour', colors: c('steel') },
      { part: 'back.cape_trim', colors: c('red') },
      { part: 'headwear.helmet_armet', colors: c('steel') }, { part: 'headwear.plumage', colors: c('red') },
    ] },
  },
  office_worker: {
    name: 'Office worker', convincing: 'partial',
    missing: 'Suit jacket, necktie, collared formal shirt and bowler/top hat exist only under CC-BY-SA/GPL; a buttoned shirt, cravat and formal trousers stand in.',
    look: { bodyType: 'male', skin: 'olive', eyes: 'brown', parts: [
      ...base(), { part: 'face.eyebrows_thin', colors: c('black') }, { part: 'hair.parted', colors: c('black') },
      { part: 'top.longsleeve_buttoned', colors: c('white') }, { part: 'accessory.cravat', colors: c('navy') },
      { part: 'legs.formal_striped', colors: c('charcoal') }, { part: 'feet.shoes', colors: c('black') },
      { part: 'accessory.glasses', colors: c('black') },
    ] },
  },
  night_hero: {
    name: 'Caped night hero', convincing: true,
    note: 'Original masked, hooded, caped vigilante; no trademarked insignia.',
    look: { bodyType: 'male', skin: 'taupe', eyes: 'gray', parts: [
      ...base(), { part: 'top.longsleeve', colors: c('charcoal') }, { part: 'legs.leggings', colors: c('charcoal') },
      { part: 'feet.boots_revised', colors: c('black') },
      { part: 'back.cape_solid', colors: c('black') }, { part: 'accessory.cape_clip', colors: { color_1: 'black', color_2: 'gold' } },
      { part: 'headwear.hood', colors: c('black') }, { part: 'accessory.mask', colors: c('black') },
    ] },
  },
  wizard: {
    name: 'Wizard', convincing: 'partial',
    missing: 'Robes and the classic pointed wizard hat are CC-BY-SA/GPL only; the star-patterned hat, a long cape and long clothes stand in.',
    look: { bodyType: 'male', skin: 'light', eyes: 'purple', parts: [
      ...base('head.male_elderly'), { part: 'face.eyebrows_thick', colors: c('white') },
      { part: 'hair.long_straight', colors: c('white') }, { part: 'facial_hair.beard_winter', colors: c('white') },
      { part: 'top.longsleeve', colors: c('purple') }, { part: 'legs.long_pants', colors: c('purple') }, { part: 'feet.shoes', colors: c('brown') },
      { part: 'back.cape_trim', colors: c('navy') },
      { part: 'headwear.star_hat', colors: c('navy') },
    ] },
  },
  pirate: {
    name: 'Pirate', convincing: true,
    look: { bodyType: 'male', skin: 'bronze', eyes: 'brown', parts: [
      ...base(), { part: 'hair.long_straight', colors: c('black') }, { part: 'facial_hair.beard_trimmed', colors: c('black') },
      { part: 'top.longsleeve_vneck', colors: c('white') }, { part: 'waist.obi', colors: c('red') },
      { part: 'legs.pantaloons', colors: c('navy') }, { part: 'feet.boots_fold', colors: c('black') },
      { part: 'accessory.eyepatch', colors: c('black') }, { part: 'headwear.tricorne_captain', colors: c('black') },
    ] },
  },
  chef: {
    name: 'Chef', convincing: 'partial',
    missing: 'No chef\'s toque under a permissive licence; the apron has no idle, sit, hop or emote frames, so it disappears in those.',
    look: { bodyType: 'female', skin: 'brown', eyes: 'brown', parts: [
      ...base('head.female'), { part: 'hair.bangs_bun', colors: c('black') },
      { part: 'top.longsleeve_buttoned', colors: c('white') }, { part: 'overgarment.apron.white' },
      { part: 'legs.pants', colors: c('charcoal') }, { part: 'feet.shoes', colors: c('black') },
      { part: 'headwear.bandana', colors: c('white') },
    ] },
  },
  farmer: {
    name: 'Farmer', convincing: true,
    look: { bodyType: 'male', skin: 'amber', eyes: 'green', parts: [
      ...base(), { part: 'face.eyebrows_thin', colors: c('chestnut') }, { part: 'hair.halfmessy', colors: c('chestnut') },
      { part: 'top.longsleeve', colors: c('red') }, { part: 'overgarment.overalls', colors: c('blue') },
      { part: 'feet.boots', colors: c('brown') }, { part: 'headwear.leather_cap', colors: c('tan') },
    ] },
  },
  professor: {
    name: 'Professor', convincing: true,
    look: { bodyType: 'male', skin: 'light', eyes: 'gray', parts: [
      ...base('head.male_elderly'), { part: 'hair.balding', colors: c('gray') }, { part: 'facial_hair.mustache_walrus', colors: c('gray') },
      { part: 'top.cardigan', colors: c('brown') }, { part: 'accessory.bowtie', colors: c('red') },
      { part: 'legs.pants', colors: c('slate') }, { part: 'feet.shoes', colors: c('brown') },
      { part: 'accessory.halfmoon_glasses', colors: c('white') },
    ] },
  },
  ninja: {
    name: 'Ninja', convincing: true,
    look: { bodyType: 'female', skin: 'light', eyes: 'brown', parts: [
      ...base('head.female'), { part: 'top.longsleeve', colors: c('black') }, { part: 'legs.pants', colors: c('black') },
      { part: 'feet.tabi_socks', colors: c('charcoal') }, { part: 'waist.obi', colors: c('red') }, { part: 'arms.bracers', colors: c('iron') },
      { part: 'headwear.hood', colors: c('black') }, { part: 'accessory.mask', colors: c('black') },
    ] },
  },
  royalty: {
    name: 'Royal', convincing: 'partial',
    missing: 'Crown and tiara are CC-BY-SA/GPL only; a long trimmed cape, jabot and beads carry the look without a crown.',
    look: { bodyType: 'female', skin: 'brown', eyes: 'brown', parts: [
      ...base('head.female'), { part: 'hair.princess', colors: c('raven') },
      { part: 'top.longsleeve_polo', colors: c('white') }, { part: 'accessory.jabot', colors: c('white') }, { part: 'accessory.beads', colors: c('gold') },
      { part: 'legs.skirt', colors: c('purple') }, { part: 'feet.shoes', colors: c('maroon') },
      { part: 'arms.epaulets', colors: c('yellow') },
      { part: 'back.cape_trim', colors: c('purple') },
    ] },
  },
  blacksmith: {
    name: 'Blacksmith', convincing: true,
    note: 'Leather armour reads as a smith\'s leather vest and, unlike the apron, has every animation.',
    look: { bodyType: 'female', skin: 'olive', eyes: 'green', parts: [
      ...base('head.female'), { part: 'face.eyebrows_thick', colors: c('carrot') }, { part: 'hair.bangs_bun', colors: c('carrot') },
      { part: 'top.sleeveless', colors: c('gray') }, { part: 'top.armour_leather', colors: { color_1: 'leather', color_2: 'iron' } },
      { part: 'arms.gloves', colors: c('iron') }, { part: 'legs.cuffed', colors: c('brown') }, { part: 'feet.boots', colors: c('black') },
      { part: 'headwear.headband', colors: c('maroon') },
    ] },
  },
  explorer: {
    name: 'Explorer', convincing: true,
    look: { bodyType: 'female', skin: 'taupe', eyes: 'green', parts: [
      ...base('head.female'), { part: 'hair.high_ponytail', colors: c('dark_brown') },
      { part: 'top.longsleeve_polo', colors: c('tan') }, { part: 'legs.shorts', colors: c('tan') },
      { part: 'feet.boots_revised', colors: c('brown') }, { part: 'arms.bracers', colors: c('bronze') },
      { part: 'headwear.cavalier_cap', colors: c('tan') }, { part: 'headwear.cap_feather', colors: c('white') },
    ] },
  },
  viking: {
    name: 'Viking', convincing: true,
    note: 'Horned helmet is the storybook look; the spectacle helmet (headwear.helmet_viking) is also imported.',
    look: { bodyType: 'male', skin: 'light', eyes: 'blue', parts: [
      ...base(), { part: 'hair.long_straight', colors: c('redhead') }, { part: 'facial_hair.beard_medium', colors: c('redhead') },
      { part: 'top.chainmail', colors: c('iron') }, { part: 'arms.bracers', colors: c('bronze') },
      { part: 'legs.pants', colors: c('brown') }, { part: 'feet.boots_fold', colors: c('brown') },
      { part: 'headwear.helmet_nasal', colors: c('steel') }, { part: 'headwear.horns', colors: c('ceramic') },
    ] },
  },
  admiral: {
    name: 'Admiral', convincing: true,
    look: { bodyType: 'female', skin: 'light', eyes: 'blue', parts: [
      ...base('head.female'), { part: 'hair.bob', colors: c('blonde') },
      { part: 'top.longsleeve_buttoned', colors: c('navy') }, { part: 'arms.epaulets', colors: c('yellow') },
      { part: 'legs.formal_striped', colors: c('navy') }, { part: 'feet.boots', colors: c('black') },
      { part: 'headwear.bicorne_admiral', colors: c('navy') },
    ] },
  },
  festive_elf: {
    name: 'Festive elf', convincing: true,
    look: { bodyType: 'female', skin: 'amber', eyes: 'green', parts: [
      ...base('head.female'), { part: 'hair.braid', colors: c('ginger') },
      { part: 'top.tshirt', colors: c('green') }, { part: 'legs.leggings', colors: c('red') }, { part: 'feet.shoes_revised', colors: c('green') },
      { part: 'headwear.elf_hat', colors: c('green') },
    ] },
  },
  villager: {
    name: 'Plain villager', convincing: true,
    look: { bodyType: 'male', skin: 'brown', eyes: 'brown', parts: [
      ...base(), { part: 'face.eyebrows_thin', colors: c('black') }, { part: 'hair.natural', colors: c('black') },
      { part: 'top.tshirt', colors: c('teal') }, { part: 'legs.cuffed', colors: c('walnut') }, { part: 'feet.boots', colors: c('brown') },
    ] },
  },
};

// Archetypes asked for or obvious, that the permissive parts cannot carry.
export const ARCHETYPE_GAPS = [
  { archetype: 'businessman in a suit', missing: 'suit jacket, necktie, collared shirt, top hat or bowler: all CC-BY-SA/GPL in the generator (see office_worker)' },
  { archetype: 'royalty with a crown', missing: 'crown and tiara: CC-BY-SA/GPL only (see royalty, crownless)' },
  { archetype: 'classic robed wizard', missing: 'robe and pointed wizard hat: CC-BY-SA/GPL only (see wizard)' },
  { archetype: 'chef with a toque', missing: 'no chef hat at all; apron lacks idle/sit/hop/emote frames (see chef)' },
  { archetype: 'astronaut, doctor, police, sports kit, modern suits', missing: 'no modern uniforms or space suits in the attribution-only set' },
  { archetype: 'superhero emblem / any named character', missing: 'trademarked; only original equivalents are made (night_hero)' },
];
