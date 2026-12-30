import type { Prisma } from '@prisma/client';
import { portalPublications, portalScope } from './portal-data';
import { commercialStageKeys, resolveCommercialStage } from './portal-leads';
import prisma from './prisma';

type Scope = Parameters<typeof portalScope>[0];
const order = [{ scheduledDate: 'asc' }, { id: 'asc' }] as const;
const fields = { id: true, caption: true, scheduledDate: true, status: true, platform: true, channels: true } as const;

export async function calendarRows(access: Scope, start: string, end: string, page: number, list: boolean) {
  const where = portalPublications(access);
  if (list) {
    const rows = await prisma.publication.findMany({ where: { ...where, scheduledDate: { gte: start, lte: end } },
      select: fields, orderBy: [...order], skip: (page - 1) * 28, take: 29 });
    return { records: rows.slice(0, 28), more: rows.length > 28, counts: new Map<string, number>() };
  }
  // Count the full period and transfer at most three cards per day.
  const records = await prisma.$queryRaw<Array<{ id: string; caption: string; scheduledDate: string; status: string; platform: string; channels: unknown; total: number }>>`
    SELECT id, caption, "scheduledDate", status, platform, channels, total FROM (
      SELECT id, left(caption, 180) AS caption, "scheduledDate", status, platform, channels,
        (count(*) OVER (PARTITION BY "scheduledDate"))::int AS total,
        row_number() OVER (PARTITION BY "scheduledDate" ORDER BY id) AS pos
      FROM public.publication
      WHERE "organizationId" = ${where.organizationId} AND "clientId" = ${where.clientId}
        AND "archivedAt" IS NULL AND status = ANY(${where.status.in}::text[])
        AND "scheduledDate" BETWEEN ${start} AND ${end}
    ) ranked WHERE pos <= 3 ORDER BY "scheduledDate", pos`;
  return { records, more: false, counts: new Map(records.map(row => [row.scheduledDate, row.total])) };
}

export async function leadRows(access: Scope, search: string, page: number, kanban: boolean, filter: string) {
  const where: Prisma.CapturedLeadWhereInput = { ...portalScope(access), ...(search ? { OR: [
    { name: { contains: search, mode: 'insensitive' } }, { campaign: { contains: search, mode: 'insensitive' } },
  ] } : {}) };
  const select = { id: true, name: true, status: true, portalStage: true, source: true, gclid: true, fbclid: true, campaign: true, createdAt: true } as const;
  const orderBy: Prisma.CapturedLeadOrderByWithRelationInput[] = [{ createdAt: 'desc' }, { id: 'desc' }];
  return prisma.$transaction(async tx => {
    const groups = kanban || filter ? await tx.capturedLead.groupBy({ by: ['status','portalStage'], where, _count: true }) : [];
    // Resolve legacy status/stage combinations exactly as on the detail page.
    const columns = commercialStageKeys.map(stage => {
      const matches = groups.filter(group => resolveCommercialStage(group) === stage);
      const count = matches.reduce((n, group) => n + group._count, 0);
      const scope = { AND: [where, { OR: matches.map(({ status, portalStage }) => ({ status, portalStage })) }] };
      return { stage, count, scope };
    });
    const selected = columns.find(col => col.stage === filter);
    const rows = kanban ? (await Promise.all(columns.filter(col => col.count).map(col =>
      tx.capturedLead.findMany({ where: col.scope, select, orderBy, take: 5 })))).flat()
      : await tx.capturedLead.findMany({ where: selected?.scope ?? where, select, orderBy, skip: (page - 1) * 30, take: 31 });
    return { list: kanban ? rows : rows.slice(0, 30), more: !kanban && rows.length > 30, columns, selected: selected?.stage };
  }, { isolationLevel: 'RepeatableRead' });
}

export function dueReturns(access: Scope, horizon: Date, page: number) {
  return prisma.capturedLead.findMany({
    where: { ...portalScope(access), status: { notIn: ['won', 'lost'] }, nextActionDate: { lte: horizon } },
    orderBy: [{ nextActionDate: 'asc' }, { id: 'asc' }], skip: (page - 1) * 20, take: 21,
    select: { id: true, name: true, nextActionDate: true },
  });
}
