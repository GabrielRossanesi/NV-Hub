import { createHash, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';

type Operation = 'task' | 'task-note' | 'client' | 'publication' | 'portal-comment' | 'portal-lead';

// Keep receipts for the lifetime of the operation. The digest only detects reuse
// of one key with changed input. Identical payloads with distinct keys are valid.
export async function claimIntent(tx: Prisma.TransactionClient, organizationId: string, userId: string,
  operation: Operation, key: unknown, payload: unknown) {
  if (typeof key !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(key)) {
    throw new Error('Identificador de envio inválido. Reabra o formulário.');
  }
  const scope = { organizationId, userId, operation, key };
  const fingerprint = createHash('sha256').update(JSON.stringify(payload, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(k => [k, value[k]])) : value)).digest('hex');
  const resultId = randomUUID();
  // The unique insert shares the serializable transaction and its retry policy
  // with the mutation and audit event. A failed transaction leaves no receipt.
  const insert = await tx.writeIntent.createMany({ data: [{ ...scope, fingerprint, resultId }], skipDuplicates: true });
  if (insert.count) return { replay: false, resultId };
  const prior = await tx.writeIntent.findUniqueOrThrow({ where: { organizationId_userId_operation_key: scope } });
  if (prior.fingerprint !== fingerprint) throw new Error('Envio já registrado com outros dados. Atualize a página.');
  return { replay: true, resultId: prior.resultId };
}
