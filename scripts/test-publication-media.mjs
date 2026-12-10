import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import sharp from 'sharp';
import { publicationRecoveryDryRun } from './publication-media-dry-run.mjs';

const library = new URL('../lib/', import.meta.url).href;
registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.startsWith(library) && /^\.\/[\w-]+$/.test(specifier)) return next(specifier + '.ts', context);
  return next(specifier, context);
} });
const { inspectPublicationSource } = await import('../lib/publication-image-browser.ts');
const { validatePublicationImage, encodePublicationImage, verifyOptimizedPublicationImage } = await import('../lib/publication-image-server.ts');
const { parsePublicationImageUrl, isPublicPublicationAddress, downloadPublicationImage, PublicationImageHttpError } = await import('../lib/publication-image-download.ts');
const { publicationImageLimits, publicationSources, imageDataPattern, isPublicationVideo } = await import('../lib/publication-media.ts');
const { mapPublicationCreatives, resolveCreativeInputs, approvalCreativeSignature, validApprovalCreativeSignature } = await import('../lib/publication-media-store.ts');

const fixture = (width, height, alpha = 1) => sharp({
  create: { width, height, channels: alpha === 1 ? 3 : 4, background: { r: 68, g: 150, b: 180, alpha } },
});
const width = 2400, height = 1600;
const pixels = Buffer.alloc(width * height * 3);
let number = 713;
for (let index = 0; index < pixels.length; index += 1) {
  number = (Math.imul(number, 1664525) + 1013904223) >>> 0;
  pixels[index] = Math.min(255, (number >>> 25) + Math.floor((index % (width * 3)) / 60));
}
const detail = Buffer.from('<svg width="1100" height="360"><rect width="1100" height="360" fill="#171a20"/><text x="28" y="104" font-family="sans-serif" font-size="28" fill="#fff">N V  ·  Estudo de legibilidade para criativos</text><text x="28" y="164" font-family="sans-serif" font-size="20" fill="#e6d1a9">Texto pequeno para teste de qualidade da imagem</text></svg>');
const large = await sharp(pixels, { raw: { width, height, channels: 3 } }).composite([{ input: detail, gravity: 'centre' }]).png().toBuffer();
assert(large.length > 4_000_000);
const images = [
  ['PNG transparente quadrado', await fixture(800, 800, 0.5).png().toBuffer(), 800, 800, true],
  ['PNG grande com texto', large, 1080, 720, false],
  ['JPG vertical com EXIF 6', await fixture(1200, 800).jpeg().withMetadata({ orientation: 6 }).toBuffer(), 720, 1080, false],
  ['JPEG panorâmico', await fixture(2560, 1440).jpeg().toBuffer(), 1080, 608, false],
  ['WebP pequeno', await fixture(180, 320, 0.3).webp().toBuffer(), 180, 320, true],
];
for (const [label, input, expectedWidth, expectedHeight, alpha] of images) {
  inspectPublicationSource(input);
  const before = performance.now();
  const optimized = await encodePublicationImage(input);
  const milliseconds = performance.now() - before;
  const result = await sharp(optimized.content).metadata();
  assert.equal(result.format, 'webp');
  assert.equal(result.width, expectedWidth);
  assert.equal(result.height, expectedHeight);
  assert.equal(result.hasAlpha, alpha);
  assert.equal(result.exif, undefined);
  assert(result.size <= publicationImageLimits.optimized);
  assert.equal((await verifyOptimizedPublicationImage(optimized.content)).content.length, optimized.content.length);
  console.log(JSON.stringify({ label, originalBytes: input.length, optimizedBytes: optimized.content.length,
    width: result.width, height: result.height, milliseconds: Math.round(milliseconds) }));
}

for (const invalid of [Buffer.from('Arquivo de texto fingindo ser imagem'), images[0][1].subarray(0, 45), Buffer.alloc(publicationImageLimits.original + 1)]) {
  await assert.rejects(encodePublicationImage(invalid));
}
assert.throws(() => inspectPublicationSource(Buffer.from('plain text')));
await assert.rejects(verifyOptimizedPublicationImage(images[0][1]));
await assert.rejects(validatePublicationImage(await fixture(12100, 10).png().toBuffer()));
await assert.rejects(downloadPublicationImage('https://localhost/image.png'), /não pode/);
for (const address of ['127.0.0.1', '10.1.2.3', '169.254.1.1', '192.0.2.5', '198.18.1.1', '::1', 'fe80::1', 'fc00::1', '2001:db8::1']) {
  assert.equal(isPublicPublicationAddress(address), false);
}
assert.equal(isPublicPublicationAddress('8.8.8.8'), true);
assert.equal(isPublicPublicationAddress('2606:4700:4700::1111'), true);
for (const address of ['ftp://example.com/file', 'https://intranet.local/image', 'https://name:pass@example.com/image', 'https://example.com:95/image']) {
  assert.throws(() => parsePublicationImageUrl(address));
}
assert.equal(parsePublicationImageUrl('https://example.com/image?width=100#section').url.href, 'https://example.com/image?width=100');
const original = 'https://example.com/creative.png';
const row = { id: 'post-a', imageUrl: original, images: [original, ''],
  creatives: [{ position: 0, source: 'external_url', name: null, originalBytes: 600000, asset: { bytes: 1000, width: 100, height: 100 } }] };
assert.equal(mapPublicationCreatives(row)[0].originalUrl, original);
assert.equal(mapPublicationCreatives(row)[0].url, '/api/publications/media/post-a/0');
const approval = { id: row.id, approvalToken: randomUUID() };
const sig = approvalCreativeSignature(approval, 0);
assert(validApprovalCreativeSignature(approval, 0, sig));
assert(!validApprovalCreativeSignature(approval, 1, sig));
assert(!validApprovalCreativeSignature({ ...approval, approvalToken: randomUUID() }, 0, sig));
assert(!validApprovalCreativeSignature({ ...approval, id: 'another' }, 0, sig));
const id = randomUUID(), organizationId = 'test-organization', userId = 'test-user';
const draft = { id, organizationId, userId, assetHash: 'sample', source: 'upload', name: 'criativo.webp', originalBytes: 1300000, originalUrl: null };
const fakeDb = {
  publicationMediaDraft: { findMany: async ({ where }) => where.organizationId === organizationId && where.userId === userId && where.id.in.includes(id) ? [draft] : [] },
  publicationMedia: { findMany: async () => [{ position: 0, assetHash: 'previous', source: 'external_url', name: null, originalBytes: 600000 }] },
};
const resolved = await resolveCreativeInputs(fakeDb, { organizationId, userId }, [{ draftId: id }, { previousIndex: 0 }], row, 'carousel');
assert.deepEqual(resolved.images, ['', original]);
assert.deepEqual(resolved.links.map(link => [link.position, link.assetHash]), [[0, 'sample'], [1, 'previous']]);
await assert.rejects(resolveCreativeInputs(fakeDb, { organizationId: 'wrong', userId }, [{ draftId: id }], null, 'single_image'));
await assert.rejects(resolveCreativeInputs(fakeDb, { organizationId, userId: 'wrong' }, [{ draftId: id }], null, 'single_image'));
await assert.rejects(resolveCreativeInputs(fakeDb, { organizationId, userId }, [{ url: original }], null, 'single_image'));

const snapshotEvents = [];
const mediaUrl = 'https://example.com/ok.png?fixture=never-log-this', missingUrl = 'https://example.com/missing.png';
const inventory = [
  { id: 'a', organizationId: 'org-a', imageUrl: mediaUrl, images: null },
  { id: 'b', organizationId: 'org-a', imageUrl: mediaUrl, images: null },
  { id: 'c', organizationId: 'org-b', imageUrl: mediaUrl, images: null },
  { id: 'd', organizationId: 'org-b', imageUrl: missingUrl, images: null, status: 'archived' },
];
const selectStatements = [];
await publicationRecoveryDryRun({
  $transaction: callback => callback({
    $executeRaw: strings => selectStatements.push(strings[0]),
    $queryRaw: async strings => strings[0].includes('transaction_read_only')
      ? [{ access: 'on' }] : [{ media: false, asset: false }],
    publication: {
      count: async () => inventory.length,
      findMany: async ({ where, take }) => inventory.filter(item => item.id > where.id.gt).slice(0, take),
    },
  }),
}, {
  limit: 2, after: '', all: true, emit: value => snapshotEvents.push(value),
  publicationSources, imageDataPattern, isPublicationVideo, PublicationImageHttpError,
  downloadPublicationImage: async url => {
    if (url === missingUrl) throw new PublicationImageHttpError(404);
    return { content: images[0][1] };
  },
  encodePublicationImage,
});
assert.equal(selectStatements[0], 'SET TRANSACTION READ ONLY');
assert(selectStatements.every(statement => statement.startsWith('SET ')));
const report = snapshotEvents.at(-1);
assert.deepEqual([report.scannedPublications, report.scanned, report.sourcesChecked, report.recoverable, report.failed], [4, 4, 2, 3, 1]);
assert.deepEqual([report.duplicatePositions, report.newObjects, report.additionalBytes, report.next], [1, 2, 2 * snapshotEvents[0].optimizedBytes, null]);
assert.deepEqual(report.failures, { 'http-404': 1 });
assert(!JSON.stringify(snapshotEvents).includes('never-log-this'));
console.log('Validação de mídia, formato real, limites de imagem, política de destino, assinatura e vínculo de rascunho aprovados.');

if (process.env.NVHUB_PUBLICATION_TEST_IMAGE_URL) {
  const remote = await downloadPublicationImage(process.env.NVHUB_PUBLICATION_TEST_IMAGE_URL);
  const optimized = await encodePublicationImage(remote.content);
  assert.equal((await sharp(optimized.content).metadata()).format, 'webp');
  assert(optimized.content.length <= publicationImageLimits.optimized);
  console.log(JSON.stringify({ label: 'Imagem pública via HTTPS', originalBytes: remote.content.length,
    optimizedBytes: optimized.content.length, width: optimized.width, height: optimized.height }));
}
