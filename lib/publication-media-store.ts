import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { browserPublicationUrl, imageDataPattern, isPublicationVideo, publicationImageLimits, publicationOriginalUrl, publicationSources,
  type PublicationCreative, type PublicationCreativeInput } from './publication-media';

export const publicationCreativeSelect = {
  position: true, source: true, name: true, originalBytes: true,
  asset: { select: { bytes: true, width: true, height: true } },
} satisfies Prisma.PublicationMediaSelect;

type StoredCreative = Prisma.PublicationMediaGetPayload<{ select: typeof publicationCreativeSelect }>;
type SourceRow = { id: string; imageUrl: string | null; images: unknown; creatives?: StoredCreative[] };

export function internalPublicationImage(id: string, position: number) {
  return `/api/publications/media/${encodeURIComponent(id)}/${position}`;
}

export function mapPublicationCreatives(row: SourceRow): PublicationCreative[] {
  return publicationSources(row).map((original, position) => {
    const creative = row.creatives?.find(item => item.position === position);
    const source = creative?.source === 'upload' || imageDataPattern.test(original) ? 'upload' : 'external_url';
    return {
      url: creative || source === 'upload' ? internalPublicationImage(row.id, position) : browserPublicationUrl(original),
      originalUrl: source === 'external_url' ? publicationOriginalUrl(original) || undefined : undefined,
      source,
      name: creative?.name ?? undefined,
      originalBytes: creative?.originalBytes ?? undefined,
      ...creative?.asset,
    };
  });
}

export function approvalCreativeSignature(row: { id: string; approvalToken: string }, position: number) {
  return createHmac('sha256', row.approvalToken).update(`publication-image:${row.id}:${position}`).digest('hex');
}

export function validApprovalCreativeSignature(row: { id: string; approvalToken: string }, position: number, signature: string) {
  return /^[a-f0-9]{64}$/.test(signature)
    && timingSafeEqual(Buffer.from(approvalCreativeSignature(row, position), 'hex'), Buffer.from(signature, 'hex'));
}

export function publicationImageResponse(request: Request, content: Uint8Array, type = 'image/webp', noStore = false) {
  const etag = '"' + createHash('sha256').update(content).digest('hex') + '"';
  const headers = {
    'Content-Type': type, 'X-Content-Type-Options': 'nosniff', ETag: etag,
    'Cache-Control': noStore ? 'private, no-store' : 'private, max-age=0, must-revalidate',
    'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
  };
  if (!noStore && request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(content), { headers });
}

export const missingPublicationImage = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });

export async function storePublicationAsset(tx: Prisma.TransactionClient, organizationId: string,
  image: { content: Uint8Array; width: number; height: number }) {
  const hash = createHash('sha256').update(image.content).digest('hex');
  await tx.publicationAsset.upsert({
    where: { organizationId_hash: { organizationId, hash } },
    create: { organizationId, hash, content: new Uint8Array(image.content), width: image.width, height: image.height, bytes: image.content.length },
    update: { touchedAt: new Date() },
    select: { hash: true },
  });
  return hash;
}

type ExistingMedia = { id: string; imageUrl: string | null; images: unknown };
type Link = { position: number; assetHash: string; source: string; name: string | null; originalBytes: number | null };

export async function resolveCreativeInputs(tx: Prisma.TransactionClient, owner: { organizationId: string; userId: string },
  inputs: PublicationCreativeInput[], previous: ExistingMedia | null, postType: string) {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > publicationImageLimits.count
    || (postType === 'single_image' && inputs.length !== 1) || (postType === 'carousel' && inputs.length < 2)) {
    throw new Error('Use uma mídia para imagem única ou de 2 a 10 mídias para carrossel.');
  }
  const originals = previous ? publicationSources(previous) : [];
  const olderLinks = previous ? await tx.publicationMedia.findMany({
    where: { publicationId: previous.id, organizationId: owner.organizationId },
    select: { position: true, assetHash: true, source: true, name: true, originalBytes: true },
  }) : [];
  const valid = inputs.every(input => input && typeof input === 'object');
  if (!valid) throw new Error('Mídia inválida.');
  const draftIds = inputs.flatMap(input => 'draftId' in input ? [input.draftId] : []);
  if (draftIds.some(id => typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id))) throw new Error('Mídia inválida.');
  const drafts = draftIds.length ? await tx.publicationMediaDraft.findMany({
    where: { ...owner, id: { in: draftIds }, expiresAt: { gt: new Date() } },
  }) : [];
  const links: Link[] = [];
  const images = inputs.map((input, position) => {
    if ('draftId' in input) {
      const draft = drafts.find(item => item.id === input.draftId);
      if (!draft) throw new Error('O preparo desta mídia expirou. Adicione o arquivo novamente.');
      links.push({ position, assetHash: draft.assetHash, source: draft.source, name: draft.name, originalBytes: draft.originalBytes });
      return draft.originalUrl || '';
    }
    if ('previousIndex' in input) {
      const index = input.previousIndex;
      if (!Number.isInteger(index) || index < 0 || index >= originals.length) throw new Error('A mídia desta publicação mudou. Reabra o editor.');
      const link = olderLinks.find(item => item.position === index);
      if (link) links.push({ ...link, position });
      return originals[index];
    }
    if (typeof input.url !== 'string' || input.url.length > 4096 || !isPublicationVideo(browserPublicationUrl(input.url))) {
      throw new Error('Capture a imagem antes de salvar ou adicione um vídeo HTTPS em MP4 ou WebM.');
    }
    return browserPublicationUrl(input.url);
  });
  return { images, links, draftIds, olderLinks, oldHashes: olderLinks.map(link => link.assetHash) };
}

export async function saveCreativeInputs(tx: Prisma.TransactionClient, owner: { organizationId: string; userId: string },
  publicationId: string, resolved: Awaited<ReturnType<typeof resolveCreativeInputs>>) {
  const scope = { publicationId, organizationId: owner.organizationId };
  if (resolved.oldHashes.length) {
    await tx.publicationAsset.updateMany({ where: { organizationId: owner.organizationId, hash: { in: resolved.oldHashes } }, data: { touchedAt: new Date() } });
    await tx.publicationMedia.deleteMany({ where: scope });
  }
  if (resolved.links.length) await tx.publicationMedia.createMany({ data: resolved.links.map(link => ({ ...scope, ...link })) });
  if (resolved.draftIds.length) {
    const consumed = await tx.publicationMediaDraft.deleteMany({
      where: { ...owner, id: { in: resolved.draftIds }, expiresAt: { gt: new Date() } },
    });
    if (consumed.count !== new Set(resolved.draftIds).size) throw new Error('A mídia já foi usada ou expirou. Adicione o arquivo novamente.');
  }
}
