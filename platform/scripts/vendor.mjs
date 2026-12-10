// Copies third-party browser files from node_modules into public/static (run after `npm install`).
//   qrcode-generator (MIT): QR encoding     jsQR (Apache-2.0): QR verification     Anton (OFL): display font
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  ['node_modules/qrcode-generator/dist/qrcode.js', 'public/static/vendor/qrcode.js'],
  ['node_modules/jsqr/dist/jsQR.js', 'public/static/vendor/jsQR.js'],
  ['node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2', 'public/static/fonts/anton-latin-400-normal.woff2'],
];
let missing = 0;
for (const [from, to] of files) {
  const src = join(root, from);
  const dst = join(root, to);
  if (!existsSync(src)) {
    console.error(`Missing ${from}. Run "npm install" first.`);
    missing++;
    continue;
  }
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  console.log(`vendored ${to}`);
}
process.exit(missing ? 1 : 0);
