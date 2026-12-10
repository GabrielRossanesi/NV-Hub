import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { parseArgs } from 'node:util';
import { PrismaClient } from '@prisma/client';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    organization: { type: 'string' }, after: { type: 'string', default: '' },
    limit: { type: 'string', default: '12' }, apply: { type: 'boolean', default: false }, all: { type: 'boolean', default: false },
  },
});
const [command] = positionals;
const organizationId = values.organization;
const limit = Number(values.limit);
const databaseUrl = process.env.NVHUB_PUBLICATION_MAINTENANCE_DATABASE_URL;
const recoveryDryRun = command === 'recover' && !values.apply;
if (!['recover', 'orphans'].includes(command) || positionals.length !== 1
  || (!organizationId?.trim() && !(recoveryDryRun && values.all && organizationId === undefined))
  || (values.all && !recoveryDryRun)
  || !Number.isInteger(limit) || limit < 1 || limit > 50 || !databaseUrl) {
  console.error('Informe recover ou orphans, --organization ID, --limit 1 a 50 e NVHUB_PUBLICATION_MAINTENANCE_DATABASE_URL. O dry-run de recover aceita --all.');
  process.exit(1);
}

// Node strips types from internal modules. Resolve extensionless TS imports
// in lib here so the CLI and the application share the exact same pipeline.
const library = new URL('../lib/', import.meta.url).href;
registerHooks({ resolve(specifier, context, next) {
  if (context.parentURL?.startsWith(library) && /^\.\/[\w-]+$/.test(specifier)) return next(specifier + '.ts', context);
  return next(specifier, context);
} });
const { publicationSources, isPublicationVideo, imageDataPattern } = await import('../lib/publication-media.ts');
const { downloadPublicationImage, PublicationImageHttpError } = await import('../lib/publication-image-download.ts');
const { encodePublicationImage } = await import('../lib/publication-image-server.ts');
const { storePublicationAsset } = await import('../lib/publication-media-store.ts');
const { publicationRecoveryDryRun } = await import('./publication-media-dry-run.mjs');

const db = new PrismaClient({ datasourceUrl: databaseUrl });
const emit = event => console.log(JSON.stringify(event));
const mode = values.apply ? 'apply' : 'dry-run';
const base = { command, mode, organizationId };
const cutoff = new Date(Date.now() - 7 * 86_400_000);

async function recover() {
  const page = await db.publication.findMany({
    where: { organizationId, id: { gt: values.after } }, orderBy: { id: 'asc' }, take: limit + 1,
    select: { id: true, imageUrl: true, images: true, updatedAt: true, creatives: { select: { position: true } } },
  });
  const rows = page.slice(0, limit);
  let scanned = 0, recovered = 0, failed = 0, skipped = 0, optimizedBytes = 0, originalBytes = 0, additionalBytes = 0;
  for (const row of rows) {
    const sources = publicationSources(row).slice(0, 12);
    for (const [position, url] of sources.entries()) {
      if (!/^https?:\/\//i.test(url) || isPublicationVideo(url) || row.creatives.some(item => item.position === position)) continue;
      scanned += 1;
      const entry = { publicationId: row.id, position };
      let stage = 'source-unavailable';
      try {
        const remote = await downloadPublicationImage(url);
        stage = 'image-rejected';
        const optimized = await encodePublicationImage(remote.content);
        stage = 'persistence-failed';
        const hash = createHash('sha256').update(optimized.content).digest('hex');
        const originalSize = remote.content.length;
        const optimizedSize = optimized.content.length;
        const outcome = await db.$transaction(async tx => {
          // Serialize with the editor and recheck the version after network I/O.
          const locked = await tx.$queryRaw`
            SELECT id FROM public.publication WHERE id = ${row.id} AND "organizationId" = ${organizationId}
              AND "updatedAt" = ${row.updatedAt} FOR UPDATE
          `;
          if (!locked.length || await tx.publicationMedia.findUnique({ where: { publicationId_position: { publicationId: row.id, position } },
            select: { position: true } })) return null;
          const existing = await tx.publicationAsset.findUnique({ where: { organizationId_hash: { organizationId, hash } }, select: { bytes: true } });
          const assetHash = await storePublicationAsset(tx, organizationId, optimized);
          await tx.publicationMedia.create({ data: { ...entry, organizationId, assetHash, source: 'external_url', originalBytes: originalSize } });
          await tx.auditLog.create({ data: { organizationId, target: row.id, userId: null,
            action: 'PUBLICATION_MEDIA_RECOVERED', details: { position, originalBytes: originalSize, optimizedBytes: optimizedSize } } });
          return { reused: !!existing };
        });
        if (!outcome) { skipped += 1; emit({ ...entry, status: 'publication-changed-or-already-recovered' }); continue; }
        recovered += 1;
        if (!outcome.reused) additionalBytes += optimizedSize;
        originalBytes += originalSize;
        optimizedBytes += optimizedSize;
        emit({ ...entry, status: 'recovered', originalBytes: originalSize, optimizedBytes: optimizedSize });
      } catch {
        failed += 1;
        emit({ ...entry, status: 'manual-review', reason: stage });
      }
    }
  }
  emit({ ...base, scannedPublications: rows.length, scanned, recoverable: recovered, recovered, failed, skipped,
    originalBytes, optimizedBytes, additionalBytes, next: page.length > limit ? rows.at(-1).id : null });
}

async function orphans() {
  const expiredDraftWhere = { organizationId, expiresAt: { lt: cutoff } };
  const expiredDrafts = await db.publicationMediaDraft.findMany({
    where: expiredDraftWhere, take: limit, orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }], select: { id: true },
  });
  const releasedDrafts = values.apply && expiredDrafts.length ? (await db.publicationMediaDraft.deleteMany({
    where: { ...expiredDraftWhere, id: { in: expiredDrafts.map(draft => draft.id) } },
  })).count : 0;
  const where = { organizationId, hash: { gt: values.after }, touchedAt: { lt: cutoff },
    media: { none: {} }, drafts: { none: { expiresAt: { gte: cutoff } } } };
  const rows = await db.publicationAsset.findMany({
    where, orderBy: { hash: 'asc' }, take: limit + 1, select: { hash: true, bytes: true },
  });
  const candidates = rows.slice(0, limit);
  let removed = 0, removedBytes = 0;
  if (values.apply) {
    for (const asset of candidates) {
      const deleted = await db.$transaction(async tx => {
        const locked = await tx.$queryRaw`
          SELECT hash FROM public.publication_asset WHERE "organizationId" = ${organizationId} AND hash = ${asset.hash} FOR UPDATE
        `;
        if (!locked.length) return 0;
        await tx.publicationMediaDraft.deleteMany({ where: { organizationId, assetHash: asset.hash, expiresAt: { lt: cutoff } } });
        return (await tx.publicationAsset.deleteMany({ where: { ...where, hash: asset.hash, drafts: { none: {} } } })).count;
      }, { isolationLevel: 'Serializable' });
      if (deleted) { removed += 1; removedBytes += asset.bytes; }
    }
  }
  emit({ ...base, graceDays: 7, candidates: candidates.length, candidateBytes: candidates.reduce((sum, row) => sum + row.bytes, 0),
    expiredDraftCandidates: expiredDrafts.length, releasedDrafts, removed, removedBytes,
    next: rows.length > limit ? candidates.at(-1).hash : null });
}

try {
  if (recoveryDryRun) {
    await publicationRecoveryDryRun(db, { organizationId, limit, after: values.after, all: values.all, emit,
      publicationSources, isPublicationVideo, imageDataPattern, downloadPublicationImage, encodePublicationImage, PublicationImageHttpError });
  } else {
    if (!await db.organization.findUnique({ where: { id: organizationId }, select: { id: true } })) throw new Error('organization');
    if (command === 'recover') await recover();
    else await orphans();
  }
} catch (error) {
  console.error(JSON.stringify({ ...base, failed: true, code: /^P\d{4}$/.test(error?.code || '') ? error.code : 'UNEXPECTED' }));
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
