// Draws the iPhone and iPad app icon from the shared pixel-art master. After `npm ci --prefix tools/asset-pipeline`:
//   node apps/phone/tooling/build-icon.mjs
// iOS cuts the corners itself and wants one 1024-pixel picture with no transparency, so the art fills the square.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Img } from '../../../tools/asset-pipeline/lib/img.mjs';

const { PNG } = createRequire(new URL('../../../tools/asset-pipeline/lib/', import.meta.url))('pngjs');
const CANVAS = 1024;
const at = (path) => fileURLToPath(new URL(path, import.meta.url));
const master = Img.fromPng(fs.readFileSync(at('../../../tools/asset-pipeline/masters/app-icon/icon-mac-32.png')));
const icon = master.scale(CANVAS / master.w);
const png = PNG.sync.write({ width: icon.w, height: icon.h, data: icon.data }, { colorType: 2 });
fs.writeFileSync(at('../ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'), png);
