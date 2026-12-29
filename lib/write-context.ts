import type { Prisma } from '@prisma/client';
import type { TenantMembership, TenantSession } from './tenant';
import { serializable } from './transaction';

export const changedCompany = 'A empresa ativa foi alterada em outra aba. Volte à empresa deste formulário e confirme antes de continuar.';

export function expectedCompany(session: TenantSession, expected: string) {
  const active = session.session.activeOrganizationId;
  if (!active || active !== expected) throw new Error(changedCompany);
  return active;
}

// The caller also checks the live membership, support scope and domain permission.
async function checkWriteSession(tx: Prisma.TransactionClient, session: TenantSession, expected: string, membership: TenantMembership) {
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

type WriteContext = {
  session: TenantSession;
  expectedOrg: string;
  membership: TenantMembership;
  clientId?: string | null;
};

// A leitura inicial restringe a operação. Antes do commit, FOR SHARE em SERIALIZABLE
// detecta linhas alteradas desde o snapshot e impede novas revogações até o commit.
// O bloqueio tardio deixa a revogação vencer enquanto a operação estiver em curso.
export function writeInContext<T>(
  { session, expectedOrg, membership, clientId }: WriteContext,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { timeout?: number },
) {
  return serializable(async tx => {
    await checkWriteSession(tx, session, expectedOrg, membership);
    const result = await operation(tx);
    const rows = await tx.$queryRaw<{ ok: number }[]>`
      SELECT 1 AS ok
        FROM public.session s
        JOIN public."user" u ON u.id = s."userId"
        JOIN public.organization o ON o.id = s."activeOrganizationId"
       WHERE s.id = ${session.session.id} AND u.id = ${session.user.id}
         AND o.id = ${expectedOrg} AND o."isActive" AND o."archivedAt" IS NULL
         AND s."expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')
         AND (${membership.viaOperatorBypass === true} OR EXISTS (
           SELECT 1 FROM public.member m
            WHERE m.id = ${membership.id} AND m."organizationId" = o.id AND m."userId" = u.id
            FOR SHARE
         ))
         AND (${clientId || null}::text IS NULL OR EXISTS (
           SELECT 1 FROM public.client c
            WHERE c.id = ${clientId || null} AND c."organizationId" = o.id
              AND c."archivedAt" IS NULL AND c.status <> 'archived'
            FOR SHARE
         ))
       FOR SHARE OF s, u, o
    `;
    if (rows.length !== 1) throw new Error(changedCompany);
    return result;
  }, options);
}
