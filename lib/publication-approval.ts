import { getPlanDefaultFeatures } from './organization-policy';
import type { Prisma } from '@prisma/client';

import { browserPublicationUrl, publicationSources } from './publication-media';

export const changedReview = 'Esta publicação foi atualizada. Confira a versão mais recente antes de enviar sua decisão.';
export const missingMedia = 'A mídia está indisponível. Tente carregar novamente ou solicite ajustes.';

export const reviewSelect = {
  id: true, organizationId: true, clientId: true, revision: true, status: true, archivedAt: true,
  images: true, imageUrl: true, postType: true,
  creatives: { select: { position: true, asset: { select: { bytes: true } } } },
} satisfies Prisma.PublicationSelect;

type Review = Prisma.PublicationGetPayload<{ select: typeof reviewSelect }>;
type Response = { decision: 'approved' | 'changes_requested' | 'comment'; comment: string | null;
  revision: number; author?: { id: string; name: string } };

// An external URL can be checked for structure only. No server download is performed.
export function hasReviewMedia(row: Review) {
  const sources = publicationSources(row);
  return sources.length >= (row.postType === 'carousel' ? 2 : 1)
    && sources.length <= 12
    && sources.every((value, position) => {
      const stored = row.creatives?.find(item => item.position === position);
      return stored ? stored.asset.bytes > 0 : !!browserPublicationUrl(value);
    });
}

export async function applyPublicationDecision(tx: Prisma.TransactionClient, row: Review,
  where: Prisma.PublicationWhereInput, response: Response) {
  const { revision, decision, comment, author } = response;
  if (row.revision !== revision || !Number.isSafeInteger(revision) || row.archivedAt) throw new Error(changedReview);
  const channel = author ? 'portal' : 'public';
  const scope = { publicationId: row.id, organizationId: row.organizationId, clientId: row.clientId, revision };
  if (decision !== 'comment') {
    if (row.status !== 'pending_approval') {
      const same = row.status === decision && await tx.publicationDecision.findFirst({
        where: { ...scope, channel, authorId: author?.id ?? null, decision, comment }, select: { id: true },
      });
      if (same) return false;
      throw new Error('Uma decisão já foi registrada. Atualize a página.');
    }
    if (decision === 'approved' && !hasReviewMedia(row)) throw new Error(missingMedia);
    const result = await tx.publication.updateMany({
      where: { ...where, id: row.id, organizationId: row.organizationId, clientId: row.clientId,
        revision, status: 'pending_approval', archivedAt: null },
      data: { status: decision, clientComments: comment },
    });
    if (result.count !== 1) throw new Error(changedReview);
  }
  await tx.publicationDecision.create({ data: {
    ...scope, decision, comment, channel, authorId: author?.id ?? null, authorName: author?.name ?? null, createdAt: new Date(),
  } });
  return true;
}

export function approvalUrl(token: string) {
  return `/a#${encodeURIComponent(token)}`;
}

export function validApprovalToken(token: unknown): token is string {
  return typeof token === 'string' && (/^approval_[a-z0-9]{8,13}_(?:[A-Za-z0-9]{12}|[a-f0-9]{48})$/.test(token)
    || /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(token));
}

export function approvalExpiry(row: { approvalToken: string; createdAt: Date }): string {
  if (!validApprovalToken(row.approvalToken)) return new Date(0).toISOString();
  let issuedAt = row.createdAt.getTime();
  if (row.approvalToken.startsWith('approval_')) {
    const value = row.approvalToken.split('_')[1];
    // Tokens históricos usam timestamp decimal; os atuais usam base 36.
    issuedAt = /^\d{13}$/.test(value) ? Number(value) : parseInt(value, 36);
  }
  if (!Number.isFinite(issuedAt) || issuedAt < Date.UTC(2020, 0, 1) || issuedAt > Date.now() + 60_000) return new Date(0).toISOString();
  return new Date(issuedAt + 24 * 60 * 60 * 1000).toISOString();
}

export function assertPublicApprovalAvailable(row: {
  clientId: string | null; client: { status: string; archivedAt: Date | null } | null;
  approvalToken: string; createdAt: Date; archivedAt: Date | null; status: string;
  organization: { isActive: boolean; archivedAt: Date | null; planId: string; features: { publications: boolean } | null };
}) {
  if (!validApprovalToken(row.approvalToken) || Date.parse(approvalExpiry(row)) <= Date.now()) throw new Error('Link expirado ou inválido.');
  if (row.clientId && (!row.client || row.client.archivedAt || row.client.status === 'archived')) throw new Error('Cliente indisponível.');
  if (row.archivedAt || !['pending_approval', 'approved', 'changes_requested'].includes(row.status)) throw new Error('Publicação indisponível para aprovação.');
  const org = row.organization;
  if (!org.isActive || org.archivedAt) throw new Error('Organização indisponível.');
  if (!(org.features?.publications ?? getPlanDefaultFeatures(org.planId as 'starter' | 'pro' | 'enterprise').publications)) throw new Error('Publicações desabilitadas.');
}
