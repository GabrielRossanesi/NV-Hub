import type { Prisma } from '@prisma/client';
import type { PortalAccess } from './portal-access';
import { portalModuleKeys } from './portal-policy';
import { civilDate } from './civil-date';
import { portalImage, sharedPublicationStatuses } from './client-portal';
import { portalInstants, type portalPeriod } from './portal-period';
import prisma from './prisma';
import { isPublicationVideo, publicationSources } from './publication-media';

type ClientScope = Pick<PortalAccess, 'organizationId' | 'clientId'>;
export const portalScope = ({ organizationId, clientId }: ClientScope) => ({ organizationId, clientId });
export const portalPublications = (access: ClientScope) => ({ ...portalScope(access), archivedAt: null,
  status: { in: [...sharedPublicationStatuses, 'scheduled', 'in_production'] } }) satisfies Prisma.PublicationWhereInput;
export const portalReports = (access: ClientScope, allowed: string[]) => ({ ...portalScope(access), archivedAt: null,
  NOT: { modules: { hasSome: portalModuleKeys.filter(module => !allowed.includes(module)) } } }) satisfies Prisma.ClientPortalReportWhereInput;

export function publicationMedia(row: { imageUrl: string | null; images: unknown; creatives?: { position: number }[] }) {
  const originals = publicationSources(row);
  return originals.slice(0, 12).flatMap((value, index) => {
    const url = portalImage(value);
    const stored = row.creatives?.some(item => item.position === index) ?? false;
    if (!url && !stored) return [];
    return [{ index, url: url ?? '', type: url && !stored && isPublicationVideo(url) ? 'video' as const : 'image' as const, stored }];
  });
}

export async function portalOverview(access: ClientScope, grants: PortalAccess['grants'], period: ReturnType<typeof portalPeriod>) {
  const scope = portalScope(access);
  const range = portalInstants(period.start, period.end), previous = portalInstants(period.previousStart, period.previousEnd);
  const leads = (createdAt: typeof range) => prisma.capturedLead.groupBy({ where: { ...scope, createdAt }, by: ['status'], _count: { _all: true } });
  const countSocial = (start: string, end: string) => prisma.publication.groupBy({ where: { ...portalPublications(access), scheduledDate: { gte: start, lte: end } }, by: ['status'], _count: { _all: true } });
  const reportWhere = { ...portalReports(access, grants.reads), periodStart: { lte: civilDate(period.end) }, periodEnd: { gte: civilDate(period.start) } };
  const [currentLeads, previousLeads, currentPosts, previousPosts, reports, commercial, days, losses] = await Promise.all([
    grants.reads.includes('leads') ? leads(range) : [], grants.reads.includes('leads') ? leads(previous) : [],
    grants.reads.includes('social') ? countSocial(period.start, period.end) : [], grants.reads.includes('social') ? countSocial(period.previousStart, period.previousEnd) : [],
    grants.reads.includes('reports') ? prisma.clientPortalReport.count({ where: reportWhere }) : null,
    grants.reads.includes('leads') ? prisma.$queryRaw<{ contacted: number; qualified: number; hours: number | null; revenue: number | null }[]>`
      SELECT count(COALESCE("firstContactAt", "lastContactAt"))::int AS contacted,
        count(*) FILTER (WHERE quality = 'qualified' OR status IN ('qualified','won'))::int AS qualified,
        avg(EXTRACT(EPOCH FROM ("firstContactAt" - "createdAt")) / 3600)::float AS hours,
        sum("saleValue") FILTER (WHERE status = 'won')::float AS revenue
      FROM captured_lead WHERE "organizationId" = ${scope.organizationId} AND "clientId" = ${scope.clientId}
        AND "createdAt" >= ${range.gte} AND "createdAt" < ${range.lt}` : [],
    grants.reads.includes('leads') ? prisma.$queryRaw<{ day: string; count: number }[]>`
      SELECT to_char("createdAt" - interval '3 hours', 'YYYY-MM-DD') AS day, count(*)::int AS count
      FROM captured_lead WHERE "organizationId" = ${scope.organizationId} AND "clientId" = ${scope.clientId}
        AND "createdAt" >= ${range.gte} AND "createdAt" < ${range.lt} GROUP BY 1 ORDER BY 1` : [],
    grants.reads.includes('leads') ? prisma.capturedLead.groupBy({ where: { ...scope, createdAt: range, status: 'lost', lossReason: { not: null } },
      by: ['lossReason'], _count: { lossReason: true }, orderBy: [{ _count: { lossReason: 'desc' } }, { lossReason: 'asc' }], take: 5 }) : [],
  ]);
  const summarize = (rows: typeof currentLeads, statuses?: string[]) => rows.reduce((sum, row) => sum + (!statuses || statuses.includes(row.status) ? row._count._all : 0), 0);
  return { days, reports, losses, commercial: commercial[0], total: summarize(currentLeads), previousTotal: summarize(previousLeads),
    open: summarize(currentLeads, ['in_progress', 'qualified']), won: summarize(currentLeads, ['won']),
    published: summarize(currentPosts, ['published', 'posted']), scheduled: summarize(currentPosts, ['scheduled', 'approved']),
    previousPublished: summarize(previousPosts, ['published', 'posted']), pending: summarize(currentPosts, ['pending_approval']) };
}

export function portalAdAccounts(access: ClientScope, provider: 'meta' | 'google') {
  return prisma.adConnection.findMany({ where: { ...portalScope(access), provider }, orderBy: { id: 'asc' },
    select: { id: true, accountName: true } });
}

export async function portalAdSummaries(access: ClientScope, providers: ('meta' | 'google')[], start: string, end: string) {
  if (!providers.length) return [];
  const { organizationId, clientId } = portalScope(access);
  return prisma.$queryRaw<{ id: string; provider: 'meta' | 'google'; label: string | null; currency: string; spend: number; clicks: number; impressions: number; conversions: number }[]>`
    SELECT ac.id, ac.provider, ac."accountName" AS label, ac.currency,
      COALESCE(sum(c.spend), 0)::float AS spend, COALESCE(sum(c.clicks), 0)::float AS clicks,
      COALESCE(sum(c.impressions), 0)::float AS impressions, COALESCE(sum(c.conversions), 0)::float AS conversions
    FROM ad_connection ac LEFT JOIN ad_campaign c ON c."connectionId" = ac.id
    WHERE ac."organizationId" = ${organizationId} AND ac."clientId" = ${clientId}
      AND ac.provider = ANY(${providers}::text[]) AND ac."periodStart" = ${start} AND ac."periodEnd" = ${end} AND ac.currency IS NOT NULL AND ac."lastSyncAt" IS NOT NULL
    GROUP BY ac.id ORDER BY ac.provider, ac.id`;
}
