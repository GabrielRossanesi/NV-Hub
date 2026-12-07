import { copyFile, readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import brand from '../lib/brand.json' with { type: 'json' };

import { fileURLToPath } from 'node:url';

const assets = new URL('../public/brand/hub/', import.meta.url);
const directory = new URL('../public/brand/', import.meta.url);
const app = new URL('../app/', import.meta.url);

// Regenerate the Next.js icons and compatibility files from the versioned brand kit.
for (const [source, target] of [['favicon.svg', 'icon.svg'], ['favicon.ico', 'favicon.ico'], ['icon-180.png', 'apple-icon.png']]) {
  await copyFile(new URL(source, assets), new URL(target, app));
}

for (const [source, target, width] of [
  ['lockup-dark.svg', 'nv-hub-logo', 636],
  ['lockup-light.svg', 'nv-hub-logo-dark', 636],
  ['app-icon.svg', 'nv-hub-symbol', 512],
]) {
  const svg = await readFile(new URL(source, assets));
  await copyFile(new URL(source, assets), new URL(target + '.svg', directory));
  const sourceWidth = (await sharp(svg).metadata()).width;
  const density = Math.ceil(72 * width / sourceWidth);
  await sharp(svg, { density }).resize({ width }).png().toFile(fileURLToPath(new URL(target + '.png', directory)));
}

const lightIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" role="img" aria-label="NV Hub"><rect width="512" height="512" rx="72" fill="${brand.white}"/><g transform="translate(72 177.6) scale(3.68)"><path fill="${brand.navy}" d="${brand.monogram.leading}"/><path fill="${brand.color}" d="${brand.monogram.accent}"/></g></svg>\n`;
await writeFile(new URL('nv-hub-symbol-light.svg', directory), lightIcon);
await sharp(Buffer.from(lightIcon)).png().toFile(fileURLToPath(new URL('nv-hub-symbol-light.png', directory)));
