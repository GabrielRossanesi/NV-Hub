'use server';

import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { requireTenantFeature } from '../../lib/authorization';
import { actionError, logServerError } from '../../lib/action-errors';
import { financeCents, financeDate, financeKinds, financeMethods, monthlyTitles } from '../../lib/tenant-finance';
import { operationalToday } from '../../lib/task-template-plan';
import { getActiveOrganizationId, getSession } from '../../lib/tenant';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import { serializable } from '../../lib/transaction';

type BaseTitle = { kind: string; title: string; counterparty: string; category: string; notes: string; clientId: string; amount: string; due: string };
type TitleInput = BaseTitle & { id?: string; version?: number; requestId: string; seriesMode: 'single' | 'split' | 'repeat'; count: number };
type SettlementInput = { id: string; version: number; requestId: string; amount: string; date: string; method: string; reference: string };
const requestPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function text(value: unknown, limit: number, label: string, required = false) {
  if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) throw new Error(`Confira o campo ${label} (até ${limit} caracteres).`);
  return value.trim();
}

async function write<T>(workspaceId: string, operation: (tx: Prisma.TransactionClient, userId: string, canReadClients: boolean) => Promise<T>) {
  try {
    const session = await getSession();
    const context = await getCurrentDatabaseTenantContext();
    if (!session || !context?.features.financial || context.supportMode || workspaceId !== context.organization.id || workspaceId !== await getActiveOrganizationId(session)) {
      throw new Error('Financeiro indisponível neste espaço de trabalho.');
    }
    const membership = await requireTenantFeature(workspaceId, 'financial', true);
    if (membership.viaOperatorBypass) throw new Error('Gerenciamento financeiro indisponível neste acesso.');
    const data = await serializable(tx => operation(tx, session.user.id, context.features.clients));
    revalidatePath('/financeiro');
    revalidatePath('/financeiro/[id]', 'page');
    revalidatePath('/dashboard');
    return { ok: true as const, data };
  } catch (error) {
    logServerError('finance.write', error);
    return { ok: false as const, error: actionError(error, 'Não foi possível salvar a alteração financeira. Tente novamente.') };
  }
}

async function currentTitle(tx: Prisma.TransactionClient, organizationId: string, id: string) {
  const row = await tx.financialTitle.findFirst({
    where: { id, organizationId },
    select: { id: true, version: true, clientId: true, cancelledAt: true, amountCents: true, settledCents: true, kind: true },
  });
  if (!row) throw new Error('Lançamento indisponível neste espaço de trabalho.');
  return row;
}

async function audit(tx: Prisma.TransactionClient, organizationId: string, userId: string, target: string, action: string, details?: Prisma.InputJsonObject) {
  await tx.auditLog.create({ data: { organizationId, userId, target, action, details } });
}

function versionCheck(expected: number | undefined, actual: number) {
  if (!Number.isInteger(expected) || expected !== actual) throw new Error('O lançamento mudou em outra janela. Recarregue a página antes de salvar.');
}

function checkRequest(requestId: string) {
  if (typeof requestId !== 'string' || !requestPattern.test(requestId)) throw new Error('Abra o formulário novamente antes de salvar.');
}

export async function saveFinancialTitle(workspaceId: string, input: TitleInput) {
  return write(workspaceId, async (tx, userId, canReadClients) => {
    if (typeof input.kind !== 'string' || !Object.hasOwn(financeKinds, input.kind)) throw new Error('Escolha o tipo do lançamento.');
    const title = text(input.title, 160, 'Descrição', true);
    const category = text(input.category, 80, 'Categoria', true);
    const counterparty = text(input.counterparty, 160, 'Cliente ou fornecedor');
    const notes = text(input.notes, 2000, 'Observações');
    const dueDate = financeDate(input.due);
    const amountCents = financeCents(input.amount);
    const clientId = text(input.clientId, 128, 'Cliente vinculado') || null;
    const existing = input.id ? await currentTitle(tx, workspaceId, input.id) : null;
    if (clientId && clientId !== existing?.clientId && (!canReadClients || !await tx.client.findFirst({
      where: { id: clientId, organizationId: workspaceId, archivedAt: null, status: { not: 'archived' } }, select: { id: true },
    }))) throw new Error('Selecione um cliente ativo deste espaço de trabalho.');
    const data = { title, category, counterparty: counterparty || null, notes: notes || null, kind: input.kind, clientId, amountCents, dueDate };
    if (existing) {
      versionCheck(input.version, existing.version);
      if (existing.cancelledAt || existing.settledCents) throw new Error('Lançamentos cancelados ou com baixas ativas não podem ser editados.');
      await tx.financialTitle.update({ where: { id: existing.id, organizationId: workspaceId }, data: { ...data, version: { increment: 1 } } });
      await audit(tx, workspaceId, userId, existing.id, 'FINANCIAL_TITLE_UPDATED');
      return { id: existing.id, count: 1 };
    }
    checkRequest(input.requestId);
    if (!['single', 'split', 'repeat'].includes(input.seriesMode)) throw new Error('Escolha uma forma de lançamento.');
    const previous = await tx.financialTitle.findFirst({ where: { id: input.requestId, organizationId: workspaceId }, select: { id: true, seriesCount: true } });
    if (previous) return { id: previous.id, count: previous.seriesCount ?? 1 };
    const entries = monthlyTitles(amountCents, dueDate, input.seriesMode === 'single' ? 1 : input.count, input.seriesMode);
    const seriesId = entries.length > 1 ? input.requestId : null;
    await tx.financialTitle.createMany({ data: entries.map((value, index) => ({
      ...data, ...value, id: index === 0 ? input.requestId : randomUUID(), organizationId: workspaceId, seriesId,
      seriesIndex: seriesId ? index + 1 : null, seriesCount: seriesId ? entries.length : null,
    })) });
    await audit(tx, workspaceId, userId, input.requestId, 'FINANCIAL_TITLE_CREATED', { count: entries.length });
    return { id: input.requestId, count: entries.length };
  });
}

export async function settleFinancialTitle(workspaceId: string, input: SettlementInput) {
  return write(workspaceId, async (tx, userId) => {
    checkRequest(input.requestId);
    const entry = await currentTitle(tx, workspaceId, input.id);
    const previous = await tx.financialSettlement.findFirst({ where: { id: input.requestId, organizationId: workspaceId, titleId: input.id }, select: { id: true } });
    if (previous) return;
    versionCheck(input.version, entry.version);
    if (entry.cancelledAt) throw new Error('O lançamento está cancelado.');
    const date = financeDate(input.date);
    if (date > operationalToday()) throw new Error('Informe a data em que o pagamento ou recebimento aconteceu.');
    if (typeof input.method !== 'string' || !Object.hasOwn(financeMethods, input.method)) throw new Error('Escolha o meio de pagamento.');
    const amountCents = financeCents(input.amount);
    if (amountCents > entry.amountCents - entry.settledCents) throw new Error('O valor da baixa supera o saldo em aberto.');
    const reference = text(input.reference, 200, 'Referência do comprovante');
    await tx.financialSettlement.create({ data: {
      id: input.requestId, organizationId: workspaceId, titleId: entry.id, date, amountCents, method: input.method,
      reference: reference || null, recordedBy: userId,
    } });
    await tx.financialTitle.update({ where: { id: entry.id, organizationId: workspaceId }, data: { settledCents: { increment: amountCents }, version: { increment: 1 } } });
    await audit(tx, workspaceId, userId, entry.id, 'FINANCIAL_SETTLEMENT_RECORDED', { settlementId: input.requestId, amountCents });
  });
}

export async function reverseFinancialSettlement(workspaceId: string, titleId: string, settlementId: string, version: number, reason: string) {
  return write(workspaceId, async (tx, userId) => {
    const entry = await currentTitle(tx, workspaceId, titleId);
    const row = await tx.financialSettlement.findFirst({ where: { id: settlementId, titleId, organizationId: workspaceId }, select: { reversedAt: true, amountCents: true } });
    if (!row) throw new Error('Baixa indisponível neste lançamento.');
    if (row.reversedAt) return;
    versionCheck(version, entry.version);
    const reversalReason = text(reason, 400, 'Motivo do estorno', true);
    await tx.financialSettlement.update({ where: { id: settlementId, organizationId: workspaceId, titleId }, data: { reversedAt: new Date(), reversedBy: userId, reversalReason } });
    await tx.financialTitle.update({ where: { id: titleId, organizationId: workspaceId }, data: { settledCents: { decrement: row.amountCents }, version: { increment: 1 } } });
    await audit(tx, workspaceId, userId, titleId, 'FINANCIAL_SETTLEMENT_REVERSED', { settlementId, amountCents: row.amountCents });
  });
}

export async function cancelFinancialTitle(workspaceId: string, id: string, version: number, reason: string) {
  return write(workspaceId, async (tx, userId) => {
    const entry = await currentTitle(tx, workspaceId, id);
    if (entry.cancelledAt) return;
    versionCheck(version, entry.version);
    if (entry.settledCents) throw new Error('Estorne as baixas ativas antes de cancelar este lançamento.');
    const cancelReason = text(reason, 400, 'Motivo do cancelamento', true);
    await tx.financialTitle.update({ where: { id, organizationId: workspaceId }, data: {
      cancelledAt: new Date(), cancelReason, version: { increment: 1 },
    } });
    await audit(tx, workspaceId, userId, id, 'FINANCIAL_TITLE_CANCELLED');
  });
}
