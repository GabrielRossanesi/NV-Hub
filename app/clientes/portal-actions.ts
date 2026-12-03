'use server';

import { randomBytes } from 'node:crypto';
import { actionError, logServerError } from '../../lib/action-errors';
import { tenantAuditAction, requireTenantFeature } from '../../lib/authorization';
import { clientPortalDays, portalHash } from '../../lib/client-portal';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { getActiveOrganizationId, getSession } from '../../lib/tenant';
import { serializable } from '../../lib/transaction';

export async function updateClientPortal(workspaceId: string, clientId: string, action: 'generate' | 'revoke') {
  try {
    if (!isDatabaseDataMode || !['generate', 'revoke'].includes(action)) throw new Error('Ação indisponível.');
    const session = await getSession();
    if (!session || workspaceId !== await getActiveOrganizationId(session)) throw new Error('Abra novamente o espaço de trabalho.');
    const membership = await requireTenantFeature(workspaceId, 'clients', true);
    await requireTenantFeature(workspaceId, 'publications', true);
    const token = action === 'generate' ? randomBytes(32).toString('base64url') : null;
    const expiresAt = token ? new Date(Date.now() + clientPortalDays * 86_400_000) : null;
    await serializable(async tx => {
      const changed = await tx.client.updateMany({
        where: { id: clientId, organizationId: workspaceId, archivedAt: null, status: { not: 'archived' } },
        data: { portalTokenHash: token ? portalHash(token) : null, portalExpiresAt: expiresAt },
      });
      if (!changed.count) throw new Error('Cliente indisponível neste espaço de trabalho.');
      await tx.auditLog.create({ data: { organizationId: workspaceId, userId: session.user.id, target: clientId,
        action: tenantAuditAction(token ? 'CLIENT_PORTAL_LINK_CREATED' : 'CLIENT_PORTAL_LINK_REVOKED', membership) } });
    });
    return { ok: true as const, path: token ? `/portal#${token}` : null, expiresAt: expiresAt?.toISOString() ?? null };
  } catch (error) {
    logServerError('client.portal.write', error);
    return { ok: false as const, error: actionError(error, 'Não foi possível alterar o acesso ao portal.') };
  }
}
