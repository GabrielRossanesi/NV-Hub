import { getPlanDefaultFeatures } from './organization-policy';
import type { Prisma } from '@prisma/client';

export function applyPublicationDecision(tx: Prisma.TransactionClient, where: Prisma.PublicationWhereInput, status: 'approved' | 'changes_requested', clientComments: string | null) {
  return tx.publication.updateMany({ where: { ...where, status: 'pending_approval', archivedAt: null }, data: { status, clientComments } });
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
  approvalToken: string; createdAt: Date; archivedAt: Date | null; status: string;
  organization: { isActive: boolean; archivedAt: Date | null; planId: string; features: { publications: boolean } | null };
}) {
  if (!validApprovalToken(row.approvalToken) || Date.parse(approvalExpiry(row)) <= Date.now()) throw new Error('Link expirado ou inválido.');
  if (row.archivedAt || !['pending_approval', 'approved', 'changes_requested'].includes(row.status)) throw new Error('Publicação indisponível para aprovação.');
  const org = row.organization;
  if (!org.isActive || org.archivedAt) throw new Error('Organização indisponível.');
  if (!(org.features?.publications ?? getPlanDefaultFeatures(org.planId as 'starter' | 'pro' | 'enterprise').publications)) throw new Error('Publicações desabilitadas.');
}
