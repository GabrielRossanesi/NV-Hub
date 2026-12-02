import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import sharp from 'sharp';
const source = await readFile(new URL('../lib/profile-photo.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const code = outputText.replaceAll("'sharp'", JSON.stringify(import.meta.resolve('sharp'))).replaceAll('"sharp"', JSON.stringify(import.meta.resolve('sharp')));
const { normalizeProfilePhoto } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
for (const format of ['jpeg', 'png', 'webp']) {
  const input = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#925d12' } })[format]().toBuffer();
  const normalized = await normalizeProfilePhoto(`data:image/${format};base64,${input.toString('base64')}`);
  const result = await sharp(Buffer.from(normalized.split(',')[1], 'base64')).metadata();
  assert.equal(result.format, 'webp'); assert.equal(result.width, 256); assert.equal(result.height, 256); assert.equal(result.exif, undefined);
}
for (const value of ['https://example.invalid/photo.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,bm90IGFuIGltYWdl', `data:image/png;base64,${'A'.repeat(350001)}`]) await assert.rejects(() => normalizeProfilePhoto(value));
console.log('7 profile photo cases passed: JPG/PNG/WebP decode, bounded resize, metadata removal and invalid payload rejection.');
