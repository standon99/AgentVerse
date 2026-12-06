// Generated from assets/manifest.json (customArt.palette). `palette.test.ts` checks it still matches.
// Kept as code, not a JSON import, so the package runs unchanged in the app's core, in a browser and in tests.

export const PALETTE_COLOURS: readonly (string | null)[] = [null,"#2b2511","#29253a","#19332d","#1c4525","#30642f","#468232","#75a743","#172038","#25562e","#40361d","#61482c","#75502d","#946b44","#4b4b60","#595e70","#6a7587","#867e7f","#818e97","#6b3c2e","#95381c","#b54936","#958080","#d38b59","#1b192b","#343043","#484152","#3e111a","#6a1d16","#173a55","#18506f","#1d607b","#217087","#2a8598","#f8bc76","#eecc8c","#f4d7a0","#825b37","#a2794b","#ad844f","#2a1722","#7b2008","#cf6f30","#3a5a72","#4f899d","#8abec9","#a4dddb","#c7cfcc","#e3e7d3","#ebede9"];

export const RAMP_DATA: Readonly<Record<string, readonly number[]>> = {
  outline: [1,2,3],
  grass: [4,5,6,7],
  foliage: [8,3,9,6,7],
  wood: [1,10,11,12,13],
  stone: [14,15,16,17,18],
  brick: [19,20,21,22,23],
  roof: [24,2,25,26,14],
  roof_red: [27,28,20,21],
  water: [29,30,31,32,33],
  sand: [34,35,36],
  soil: [37,13,38,39],
  metal: [24,2,25,14],
  cloth_warm: [40,41,21,42],
  cloth_cool: [43,44,45,46],
  highlight: [47,48,49],
};

export const RAMP_ORDER: readonly string[] = ["outline","grass","foliage","wood","stone","brick","roof","roof_red","water","sand","soil","metal","cloth_warm","cloth_cool","highlight"];
