import type { Prisma } from '@prisma/client';
import { leadStages, parseLeadContact, parseLeadUpdate, type LeadChange, type LeadStage } from './lead-follow-up';
import { taskDay } from './task-template-plan';

export function availableLead(organizationId: string) {
  return { organizationId, client: { archivedAt: null, status: { not: 'archived' } } } satisfies Prisma.CapturedLeadWhereInput;
}

export function availableLeadMember(organizationId: string) {
  return { organizationId, disabledAt: null, user: { disabledAt: null } } satisfies Prisma.MemberWhereInput;
}

export async function saveLeadChange(tx: Prisma.TransactionClient, scope: { organizationId: string; leadId: string; userId: string; actorName: string }, change: LeadChange) {
  const { organizationId, leadId, userId, actorName } = scope;
  const input = change.input;
  if (typeof input.requestId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.requestId) ||
      !Number.isSafeInteger(input.version) || input.version < 0) throw new Error('Atualize o atendimento antes de salvar.');
  const current = await tx.capturedLead.findFirst({
    where: { id: leadId, ...availableLead(organizationId) },
    select: { version: true, status: true, assignedUserId: true, nextAction: true, nextActionDate: true, firstContactAt: true, lastContactAt: true, convertedAt: true },
  });
  if (!current) throw new Error('Lead indisponível neste espaço de trabalho.');
  const duplicate = await tx.leadActivity.findFirst({
    where: { id: input.requestId, leadId, organizationId, kind: change.kind }, select: { id: true },
  });
  if (duplicate) return;
  if (current.version !== input.version) throw new Error('O atendimento mudou em outra janela. Atualize a página antes de salvar.');

  let data: Prisma.CapturedLeadUncheckedUpdateManyInput;
  let detail: string;
  let channel: string | null = null;
  if (change.kind === 'update') {
    const update = parseLeadUpdate(change.input);
    const person = update.assignedUserId ? await tx.member.findFirst({
      where: { ...availableLeadMember(organizationId), userId: update.assignedUserId },
      select: { user: { select: { name: true } } },
    }) : null;
    if (update.assignedUserId && !person) throw new Error('Selecione um responsável ativo deste espaço de trabalho.');
    const dateChanged = current.nextActionDate?.getTime() !== update.nextActionDate?.getTime();
    const lines = [
      current.status !== update.status ? `Etapa: ${leadStages[current.status as LeadStage]} → ${leadStages[update.status]}` : '',
      current.assignedUserId !== update.assignedUserId ? `Responsável: ${person?.user.name ?? 'Sem responsável'}` : '',
      dateChanged || current.nextAction !== update.nextAction ? update.nextActionDate
        ? `Próxima ação: ${update.nextAction} · ${taskDay(update.nextActionDate).split('-').reverse().join('/')}` : 'Próxima ação removida.' : '',
    ].filter(Boolean);
    if (!lines.length) return;
    detail = lines.join('\n');
    data = { ...update, ...(current.status !== update.status ? { portalStage: null,
      ...(update.status === 'won' ? { convertedAt: current.convertedAt ?? new Date() } : { convertedAt: null, saleValue: null }),
      ...(update.status !== 'lost' ? { lossReason: null } : {}),
    } : {}) };
  } else if (change.kind === 'contact') {
    ({ detail, channel } = parseLeadContact(change.input));
    const now = new Date();
    data = { firstContactAt: current.firstContactAt ?? (current.lastContactAt ? null : now), lastContactAt: now,
      ...(current.status === 'new' ? { status: 'in_progress', portalStage: null } : {}) };
  } else {
    throw new Error('Ação indisponível.');
  }
  const updated = await tx.capturedLead.updateMany({
    where: { id: leadId, organizationId, version: input.version },
    data: { ...data, version: { increment: 1 } },
  });
  if (!updated.count) throw new Error('O atendimento mudou em outra janela. Atualize a página antes de salvar.');
  await tx.leadActivity.create({ data: { id: input.requestId, organizationId, leadId, actorName, kind: change.kind, detail, channel } });
  await tx.auditLog.create({ data: {
    organizationId, userId, target: leadId, action: change.kind === 'update' ? 'CAPTURED_LEAD_UPDATED' : 'CAPTURED_LEAD_CONTACT_REGISTERED',
  } });
}
