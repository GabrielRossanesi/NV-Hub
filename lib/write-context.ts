import type { Prisma } from '@prisma/client';
import type { TenantMembership, TenantSession } from './tenant';

export const changedCompany = 'A empresa ativa foi alterada em outra aba. Volte à empresa deste formulário e confirme antes de continuar.';

export function expectedCompany(session: TenantSession, expected: string) {
  const active = session.session.activeOrganizationId;
  if (!active || active !== expected) throw new Error(changedCompany);
  return active;
}

// The caller also checks the live membership, support scope and domain permission.
export async function checkWriteSession(tx: Prisma.TransactionClient, session: TenantSession, expected: string, membership: TenantMembership) {
  const activeOrganizationId = expectedCompany(session, expected);
  const current = await tx.session.findFirst({
    where: { id: session.session.id, userId: session.user.id, activeOrganizationId,
      supportOrganizationId: session.session.supportOrganizationId ?? null, expiresAt: { gt: new Date() },
      user: { disabledAt: null, portalOnly: false, mustChangePassword: false,
        ...(membership.viaOperatorBypass
          ? { platformRole: 'platform_admin', twoFactorEnabled: true }
          : { memberships: { some: { id: membership.id, organizationId: activeOrganizationId,
              version: membership.version, role: membership.role, disabledAt: null,
              organization: { isActive: true, archivedAt: null } } } }),
      },
      ...(session.session.mfaVerified ? { mfaVerified: true } : {}),
    },
    select: { id: true },
  });
  if (!current) throw new Error(changedCompany);
}
