import { createHash } from 'node:crypto';

function sourceFailure(error, PublicationImageHttpError) {
  if (error instanceof PublicationImageHttpError && error.status >= 300 && error.status <= 599) return `http-${error.status}`;
  const code = error?.code;
  const message = error instanceof Error ? error.message : '';
  if (message.includes('não pode ser acessado pelo NV Hub')) return 'destination-rejected';
  if (message.startsWith('Escolha uma URL que retorne')) return 'not-supported-image';
  if (message.includes('excede 20 MB')) return 'source-too-large';
  if (['ENOTFOUND', 'ENODATA', 'ESERVFAIL', 'EAI_AGAIN', 'EREFUSED'].includes(code)) return 'dns-unavailable';
  if (['ETIMEDOUT', 'ABORT_ERR', 'ETIMEOUT'].includes(code) || message.includes('Tempo de conexão')) return 'source-timeout';
  if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)) return 'connection-unavailable';
  if (typeof code === 'string' && /^(CERT_|ERR_TLS_|UNABLE_TO_|SELF_SIGNED_)/.test(code)) return 'tls-rejected';
  return 'source-unavailable';
}

function inReadOnlySnapshot(db, read) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    await tx.$executeRaw`SET LOCAL statement_timeout = '8s'`;
    await tx.$executeRaw`SET LOCAL lock_timeout = '2s'`;
    const [mode] = await tx.$queryRaw`SELECT current_setting('transaction_read_only') AS access`;
    if (mode.access !== 'on') throw new Error('publication-read-only-required');
    return read(tx);
  }, { isolationLevel: 'RepeatableRead', maxWait: 8000, timeout: 25000 });
}

export async function publicationRecoveryDryRun(db, { organizationId, limit, after, all, emit, publicationSources,
  isPublicationVideo, imageDataPattern, downloadPublicationImage, encodePublicationImage, PublicationImageHttpError }) {
  const snapshot = await inReadOnlySnapshot(db, async tx => {
    const [schema] = await tx.$queryRaw`SELECT
      to_regclass('public.publication_media') IS NOT NULL AS media,
      to_regclass('public.publication_asset') IS NOT NULL AS asset`;
    if (schema.media !== schema.asset) throw new Error('publication-media-schema-incomplete');
    if (organizationId && !await tx.organization.findUnique({ where: { id: organizationId }, select: { id: true } })) {
      throw new Error('publication-organization-not-found');
    }
    const scope = organizationId ? { organizationId } : {};
    const total = await tx.publication.count({ where: scope });
    const rows = [];
    let cursor = after;
    let next = null;
    do {
      const batch = await tx.publication.findMany({
        where: { ...scope, id: { gt: cursor } }, orderBy: { id: 'asc' }, take: limit + 1,
        select: { id: true, organizationId: true, imageUrl: true, images: true, status: true, archivedAt: true },
      });
      rows.push(...batch.slice(0, limit));
      next = batch.length > limit ? batch[limit - 1].id : null;
      cursor = next;
    } while (all && next);

    const links = new Map();
    if (schema.media) {
      for (let start = 0; start < rows.length; start += 100) {
        const refs = await tx.publicationMedia.findMany({
          where: { ...scope, publicationId: { in: rows.slice(start, start + 100).map(row => row.id) } },
          select: { publicationId: true, position: true },
        });
        for (const ref of refs) {
          if (!links.has(ref.publicationId)) links.set(ref.publicationId, new Set());
          links.get(ref.publicationId).add(ref.position);
        }
      }
    }
    return { rows, schema, links, next, total };
  });

  let archivedPublications = 0, publicationsWithoutMedia = 0;
  let scanned = 0, recoverable = 0, failed = 0, embedded = 0, existing = 0, videos = 0, invalid = 0, ignoredPositions = 0;
  let originalBytes = 0, optimizedBytes = 0, duplicatePositions = 0;
  const byOrganization = new Map();
  const bySource = new Map();
  const candidates = new Set();
  const failures = new Map();

  for (const row of snapshot.rows) {
    const archived = !!row.archivedAt || row.status === 'archived';
    if (archived) archivedPublications += 1;
    const sources = publicationSources(row);
    const linkedPositions = snapshot.links.get(row.id);
    if (!linkedPositions?.size && !sources.some(Boolean)) publicationsWithoutMedia += 1;
    ignoredPositions += Math.max(0, sources.length - 12);
    for (const [position, url] of sources.slice(0, 12).entries()) {
      if (linkedPositions?.has(position)) { existing += 1; continue; }
      if (imageDataPattern.test(url)) { embedded += 1; continue; }
      if (isPublicationVideo(url)) { videos += 1; continue; }
      if (!/^https?:\/\//i.test(url)) { if (url) invalid += 1; continue; }
      candidates.add(row.id);
      scanned += 1;
      let result = bySource.get(url);
      if (!result) {
        let reason = 'source-unavailable';
        try {
          const remote = await downloadPublicationImage(url);
          reason = 'image-rejected';
          const image = await encodePublicationImage(remote.content);
          result = { hash: createHash('sha256').update(image.content).digest('hex'),
            originalBytes: remote.content.length, optimizedBytes: image.content.length };
        } catch (error) {
          result = { reason: reason === 'source-unavailable' ? sourceFailure(error, PublicationImageHttpError) : reason };
        }
        bySource.set(url, result);
      }
      const entry = { organizationId: row.organizationId, publicationId: row.id, position, archived };
      if (result.reason) {
        failed += 1;
        failures.set(result.reason, (failures.get(result.reason) ?? 0) + 1);
        emit({ ...entry, status: 'manual-review', reason: result.reason });
        continue;
      }
      recoverable += 1;
      originalBytes += result.originalBytes;
      optimizedBytes += result.optimizedBytes;
      if (!byOrganization.has(row.organizationId)) byOrganization.set(row.organizationId, new Map());
      const objects = byOrganization.get(row.organizationId);
      if (objects.has(result.hash)) duplicatePositions += 1;
      objects.set(result.hash, result.optimizedBytes);
      emit({ ...entry, status: 'recoverable', originalBytes: result.originalBytes, optimizedBytes: result.optimizedBytes });
    }
  }
  let additionalBytes = 0, newObjects = 0, reusedObjects = 0;
  for (const [tenant, objects] of byOrganization) {
    const hashes = [...objects.keys()];
    const stored = new Set();
    if (snapshot.schema.asset) {
      await inReadOnlySnapshot(db, async tx => {
        for (let start = 0; start < hashes.length; start += 100) {
          const matches = await tx.publicationAsset.findMany({
            where: { organizationId: tenant, hash: { in: hashes.slice(start, start + 100) } },
            select: { hash: true },
          });
          for (const match of matches) stored.add(match.hash);
        }
      });
    }
    for (const [hash, bytes] of objects) {
      if (stored.has(hash)) { reusedObjects += 1; continue; }
      newObjects += 1;
      additionalBytes += bytes;
    }
  }
  emit({ command: 'recover', mode: 'dry-run', organizationId: organizationId ?? null, readOnly: true,
    storageTablesPresent: snapshot.schema.asset, catalogPublications: snapshot.total, scannedPublications: snapshot.rows.length,
    workspaces: new Set(snapshot.rows.map(row => row.organizationId)).size, archivedPublications,
    publicationsWithCandidates: candidates.size, publicationsWithoutMedia, embedded, existing, videos, invalid, ignoredPositions,
    scanned, sourcesChecked: bySource.size, recoverable, recovered: 0, failed, skipped: 0, failures: Object.fromEntries(failures),
    originalBytes, optimizedBytes, additionalBytes, newObjects, reusedObjects, duplicatePositions,
    next: snapshot.next });
}
