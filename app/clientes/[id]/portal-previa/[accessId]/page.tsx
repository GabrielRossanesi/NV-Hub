import Link from 'next/link';
import { notFound } from 'next/navigation';
import { portalClientSelect, portalServiceSelect } from '../../../../../lib/portal-access';
import { managedPortalClient, portalManager } from '../../../../../lib/portal-admin';
import { portalPeriod } from '../../../../../lib/portal-period';
import { portalGrants } from '../../../../../lib/portal-policy';
import { getActiveOrganizationId } from '../../../../../lib/tenant';
import { serializable } from '../../../../../lib/transaction';
import PortalOverviewPage from '../../../../portal/portal-overview';
import PortalShell from '../../../../portal/portal-shell';

export default async function PortalPreview({ params }: { params: Promise<{ id: string; accessId: string }> }) {
  const { id, accessId } = await params;
  const view = await (async () => {
    const manager = await portalManager(await getActiveOrganizationId());
    return serializable(async tx => {
      const client = await managedPortalClient(tx, manager, id);
      if (!client.portalEnabled) return null;
      const row = await tx.clientPortalAccess.findFirst({ where: { id: accessId, clientId: id, organizationId: manager.organizationId, status: 'active',
        user: { portalOnly: true, emailVerified: true, disabledAt: null, platformRole: null, mustChangePassword: false } },
        select: { id: true, clientId: true, organizationId: true, permissions: true, notifications: true, notificationsSeenAt: true,
          user: { select: { name: true, email: true, phone: true, profileVersion: true } },
          client: { select: { ...portalClientSelect, portalStages: true, contractedServices: portalServiceSelect() } } } });
      if (!row?.user) return null;
      const grants = portalGrants(row.permissions, row.client.contractedServices.flatMap(service => service.portalModule ? [service.portalModule] : []), client.publicationsEnabled);
      return { ...row, user: row.user, grants };
    });
  })().catch(() => null);
  if (!view) notFound();
  return <PortalShell access={view} preview>
    <Link href={`/clientes/${encodeURIComponent(id)}`} className="text-sm font-semibold text-primary hover:underline">Voltar ao cadastro</Link>
    <PortalOverviewPage access={view} period={portalPeriod({})} preview />
  </PortalShell>;
}
