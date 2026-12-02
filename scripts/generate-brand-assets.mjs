import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import brand from '../lib/brand.json' with { type: 'json' };

// Export the same geometry used by the inline, theme-aware app logo.
const root = new URL('../', import.meta.url);
function symbolMarkup(theme) {
  const colors = brand.colors[theme];
  return `  <rect width="64" height="64" rx="15" fill="${colors.background}"/>\n${brand.paths.map(path => `  <path d="${path}" fill="${colors.foreground}"/>`).join('\n')}\n`;
}
function symbolSvg(theme) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none">\n${symbolMarkup(theme)}</svg>\n`;
}
const symbol = Buffer.from(symbolSvg('dark'));
const lightSymbol = Buffer.from(symbolSvg('light'));
await writeFile(new URL('public/brand/nv-hub-symbol.svg', root), symbol);
await writeFile(new URL('public/brand/nv-hub-symbol-light.svg', root), lightSymbol);
await writeFile(new URL('public/brand/nv-hub-symbol-light.png', root), await sharp(lightSymbol).resize(512, 512).png().toBuffer());
for (const [suffix, foreground, gold] of [['', '#181A20', '#925D12'], ['-dark', '#F2F1ED', '#D8AA58']]) {
  const symbolContent = symbolMarkup(suffix ? 'dark' : 'light');
  const width = 212;
  const logo = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="64" viewBox="0 0 ${width} 64">${symbolContent}<g font-family="Geist, Arial, sans-serif" font-size="36"><text x="80" y="45" fill="${foreground}" font-weight="700" letter-spacing="-2.16">NV</text><text x="135" y="45" fill="${gold}" font-weight="500" letter-spacing="-1.26">Hub</text></g></svg>\n`;
  await writeFile(new URL(`public/brand/nv-hub-logo${suffix}.svg`, root), logo);
  await writeFile(new URL(`public/brand/nv-hub-logo${suffix}.png`, root), await sharp(Buffer.from(logo)).resize({ width: width * 3 }).png().toBuffer());
}
await writeFile(new URL('app/icon.svg', root), symbol);
await writeFile(new URL('public/brand/nv-hub-symbol.png', root), await sharp(symbol).resize(512, 512).png().toBuffer());
await writeFile(new URL('app/apple-icon.png', root), await sharp(symbol).resize(180, 180).flatten({ background: '#181A20' }).png().toBuffer());

// A multi-resolution ICO, including native 16px and 32px representations.
const sizes = [16, 32, 48];
const images = await Promise.all(sizes.map(size => sharp(symbol).resize(size, size).png().toBuffer()));
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
images.forEach((data, index) => {
  const entry = 6 + index * 16;
  header[entry] = sizes[index];
  header[entry + 1] = sizes[index];
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(data.length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += data.length;
});
await writeFile(new URL('app/favicon.ico', root), Buffer.concat([header, ...images]));
console.log('NV Hub: logos, SVG/PNG symbol, Apple icon 180px and ICO 16/32/48px generated.');
