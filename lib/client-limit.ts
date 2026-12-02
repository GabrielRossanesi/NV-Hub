import type { Prisma } from '@prisma/client';
import { clientLimits } from './organization-policy';

export async function enforceClientLimit(tx: Prisma.TransactionClient, organizationId: string) {
  const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { planId: true } });
  if (!org) throw new Error('Organização indisponível.');
  const max = clientLimits[org.planId as keyof typeof clientLimits] ?? clientLimits.starter;
  const count = await tx.client.count({ where: { organizationId, status: { not: 'archived' } } });
  if (count >= max) throw new Error(`Limite do Plano Atingido (${max} clientes). Faça o upgrade do seu plano.`);
}
