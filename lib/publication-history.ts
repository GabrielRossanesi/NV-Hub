import type { Prisma } from '@prisma/client';

const select = { id: true, decision: true, revision: true, channel: true, authorName: true, createdAt: true, comment: true };
export type HistoryEvent = Prisma.PublicationDecisionGetPayload<{ select: typeof select }>;

export async function decisionHistory(db: Prisma.TransactionClient, scope: {
  organizationId: string; publicationId: string; clientId?: string;
}, page = 0) {
  if (!Number.isSafeInteger(page) || page < 0 || page > 100000) throw new Error('Página inválida.');
  const rows = await db.publicationDecision.findMany({ where: scope, select,
    orderBy: [{ createdAt: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }], take: 31, skip: page * 30 });
  return { rows: rows.slice(0, 30), more: rows.length > 30 };
}
