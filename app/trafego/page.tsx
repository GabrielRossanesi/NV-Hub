import ModuleUnavailable from '../../components/module-unavailable';
import { buildTrafficOverview } from '../../lib/ads-overview';
import prisma from '../../lib/prisma';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import TrafficOverview from './traffic-overview';

export default async function TrafficPage({ searchParams }: { searchParams: Promise<{ cliente?: string | string[] }> }) {
  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.clients) return <ModuleUnavailable title="Tráfego pago" description="Este recurso está disponível nos espaços de trabalho com Clientes habilitados." />;

  const organizationId = context.organization.id;
  const { cliente } = await searchParams;
  const activeClient = { organizationId, archivedAt: null, status: { not: 'archived' } };
  const [clients, connections, groups] = await prisma.$transaction(async tx => {
    const clients = await tx.client.findMany({
      where: activeClient, select: { id: true, companyName: true }, orderBy: [{ companyName: 'asc' }, { id: 'asc' }],
    });
    const clientId = typeof cliente === 'string' && clients.some(client => client.id === cliente) ? cliente : undefined;
    const where = { organizationId, clientId, client: activeClient };
    const connections = await tx.adConnection.findMany({
      where, select: {
        id: true, clientId: true, client: { select: { companyName: true } }, provider: true, accountName: true, accountId: true,
        timezone: true, currency: true, budget: true, amountDue: true, lastSyncAt: true, lastError: true, periodStart: true, periodEnd: true,
      }, orderBy: [{ client: { companyName: 'asc' } }, { provider: 'asc' }, { accountId: 'asc' }],
    });
    const groups = connections.length ? await tx.adCampaign.groupBy({
      where: { connection: where }, by: ['connectionId', 'status'], _sum: { spend: true }, _count: { _all: true },
    }) : [];
    return [clients, connections, groups] as const;
  }, { isolationLevel: 'RepeatableRead' });

  const rows = buildTrafficOverview(connections.map(item => ({
    id: item.id, clientId: item.clientId, clientName: item.client.companyName,
    provider: item.provider, label: item.accountName || item.accountId,
    timezone: item.timezone, currency: item.currency, budget: item.budget === null ? null : Number(item.budget),
    amountDue: item.provider === 'meta' && item.amountDue !== null ? Number(item.amountDue) : null,
    lastSyncAt: item.lastSyncAt, syncFailed: !!item.lastError, periodStart: item.periodStart, periodEnd: item.periodEnd,
  })), groups.map(group => ({
    connectionId: group.connectionId, status: group.status, count: group._count._all, spend: Number(group._sum.spend),
  })));

  return <TrafficOverview key={organizationId} rows={rows} clients={clients}
    selected={typeof cliente === 'string' ? clients.find(client => client.id === cliente) : undefined} />;
}
