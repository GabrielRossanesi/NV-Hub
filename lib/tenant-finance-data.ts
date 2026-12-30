import type { Prisma } from '@prisma/client';
import prisma from './prisma';
import { taskDay } from './task-template-plan';
import { financePeriod, financeStatuses, type FinanceFilters, type FinanceKind } from './tenant-finance';

const amountField = prisma.financialTitle.fields.amountCents;
export const financeOpen = { cancelledAt: null, settledCents: { lt: amountField } } satisfies Prisma.FinancialTitleWhereInput;
export const financeTitleSelect = {
  id: true, title: true, kind: true, category: true, counterparty: true, dueDate: true,
  amountCents: true, settledCents: true, cancelledAt: true, seriesIndex: true, seriesCount: true,
} satisfies Prisma.FinancialTitleSelect;

export function financeTitleWhere(organizationId: string, filters: FinanceFilters, today: Date): Prisma.FinancialTitleWhereInput {
  const statuses: Record<keyof typeof financeStatuses | 'balance', Prisma.FinancialTitleWhereInput> = {
    balance: financeOpen,
    open: { cancelledAt: null, settledCents: 0 },
    partial: { ...financeOpen, settledCents: { gt: 0, lt: amountField } },
    settled: { cancelledAt: null, settledCents: { equals: amountField } },
    cancelled: { cancelledAt: { not: null } },
  };
  const range = filters.month === 'todos' ? null : financePeriod(filters.month);
  const search = filters.search.replace(/[\\%_]/g, '\\$&');
  return {
    organizationId,
    kind: filters.kind === 'all' ? undefined : filters.kind,
    AND: [
      ...(range ? [{ dueDate: { gte: range.start, lt: range.end } }] : []),
      ...(filters.due !== 'all' ? [{ ...financeOpen, dueDate: filters.due === 'overdue' ? { lt: today } : { gte: today } }] : []),
      ...(filters.status !== 'all' ? [statuses[filters.status]] : []),
    ],
    OR: search ? [
      { title: { contains: search, mode: 'insensitive' } },
      { counterparty: { contains: search, mode: 'insensitive' } },
      { category: { contains: search, mode: 'insensitive' } },
    ] : undefined,
  };
}

type FlowDay = { date: string; received: number; paid: number; toReceive: number; toPay: number };
export type FinanceSummary = Omit<FlowDay, 'date'> & { overdueReceivables: number; overduePayables: number; entryCount: number; days: FlowDay[] };

export async function getFinanceSummary(organizationId: string, month: string, today: Date): Promise<FinanceSummary> {
  const { start, end } = financePeriod(month);
  const kinds: FinanceKind[] = ['receivable', 'payable'];
  return prisma.$transaction(async tx => {
    const periods = await Promise.all(kinds.map(async kind => ({
      kind,
      settled: await tx.financialSettlement.groupBy({
        by: ['date'], where: { organizationId, title: { kind }, reversedAt: null, date: { gte: start, lt: end } }, _sum: { amountCents: true },
      }),
      open: await tx.financialTitle.groupBy({
        by: ['dueDate'], where: { organizationId, ...financeOpen, kind, dueDate: { gte: start, lt: end } }, _sum: { amountCents: true, settledCents: true },
      }),
    })));
    const overdue = await tx.financialTitle.groupBy({
      by: ['kind'], where: { organizationId, ...financeOpen, dueDate: { lt: today } }, _sum: { amountCents: true, settledCents: true },
    });
    const count = await tx.financialTitle.count({ where: { organizationId } });
    const flow = new Map<string, FlowDay>();
    function day(date: Date) {
      const key = taskDay(date);
      const existing = flow.get(key);
      if (existing) return existing;
      const value = { date: key, received: 0, paid: 0, toReceive: 0, toPay: 0 };
      flow.set(key, value);
      return value;
    }
    for (const period of periods) {
      const isIncome = period.kind === 'receivable';
      for (const row of period.settled) day(row.date)[isIncome ? 'received' : 'paid'] = row._sum.amountCents ?? 0;
      for (const row of period.open) day(row.dueDate)[isIncome ? 'toReceive' : 'toPay'] = (row._sum.amountCents ?? 0) - (row._sum.settledCents ?? 0);
    }
    const days = Array.from(flow.values()).sort((a, b) => a.date.localeCompare(b.date));
    const overdueAmount = (kind: FinanceKind) => {
      const sum = overdue.find(row => row.kind === kind)?._sum;
      return (sum?.amountCents ?? 0) - (sum?.settledCents ?? 0);
    };
    const totals = days.reduce((acc, row) => ({
      received: acc.received + row.received, paid: acc.paid + row.paid,
      toReceive: acc.toReceive + row.toReceive, toPay: acc.toPay + row.toPay,
    }), { received: 0, paid: 0, toReceive: 0, toPay: 0 });
    return { ...totals, days, overdueReceivables: overdueAmount('receivable'), overduePayables: overdueAmount('payable'), entryCount: count };
  }, { isolationLevel: 'RepeatableRead' });
}
