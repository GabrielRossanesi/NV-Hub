import { civilDate } from './civil-date';
import { addTaskDays, nextTaskOccurrence, taskDay } from './task-template-plan';

export const financeKinds = { receivable: 'A receber', payable: 'A pagar' } as const;
export type FinanceKind = keyof typeof financeKinds;
export const financeStatuses = { open: 'Sem baixa', partial: 'Parcial', settled: 'Liquidado', cancelled: 'Cancelado' } as const;
export type FinanceStatus = keyof typeof financeStatuses;
export const financeMethods = { pix: 'Pix', transfer: 'Transferência', boleto: 'Boleto', card: 'Cartão', cash: 'Dinheiro', other: 'Outro' } as const;
export const maxFinanceCents = 2_147_483_647;
export const maxSeriesCount = 24;
export const financeMonthPattern = /^(?:19\d{2}|20\d{2}|2100)-(?:0[1-9]|1[0-2])$/;
const moneyFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const financeMoney = (cents: number) => moneyFormat.format(cents / 100);
export const financeAmount = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

export function financeDate(value: string) {
  if (typeof value !== 'string' || !financeMonthPattern.test(value.slice(0, 7))) throw new Error('Informe uma data entre 1900 e 2100.');
  return civilDate(value);
}

export function financeCents(value: string) {
  const input = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{1,10}(?:[,.]\d{1,2})?$|^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(input) || input.length > 16) throw new Error('Informe um valor em reais com até duas casas decimais.');
  const normalized = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(input) ? input.replaceAll('.', '') : input;
  const [whole, cents = ''] = normalized.split(/[,.]/);
  const amount = Number(whole) * 100 + Number(cents.padEnd(2, '0'));
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > maxFinanceCents) throw new Error('Informe um valor maior que zero e dentro do limite do lançamento.');
  return amount;
}

export function financePeriod(month: string) {
  const start = financeDate(`${month}-01`);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return { start, end };
}

export type FinanceFilters = { month: string; kind: FinanceKind | 'all'; status: FinanceStatus | 'all' | 'balance'; due: 'all' | 'overdue' | 'current'; search: string };
export function financeFilters(params: Record<string, string | string[] | undefined>, today: string): FinanceFilters {
  const read = (key: string) => typeof params[key] === 'string' ? params[key] : '';
  const month = read('mes'), kind = read('tipo'), status = read('situacao');
  return {
    month: month === 'todos' || financeMonthPattern.test(month) ? month : today.slice(0, 7),
    kind: Object.hasOwn(financeKinds, kind) ? kind as FinanceKind : 'all',
    due: status === 'overdue' || read('vencimento') === 'overdue' ? 'overdue' : read('vencimento') === 'current' ? 'current' : 'all',
    status: status === 'balance' ? 'balance' : Object.hasOwn(financeStatuses, status) ? status as FinanceStatus : 'all',
    search: read('busca').trim().slice(0, 140),
  };
}

export function financeParams(filters: FinanceFilters) {
  return new URLSearchParams({ mes: filters.month, tipo: filters.kind, situacao: filters.status, vencimento: filters.due, busca: filters.search });
}

export function financeStatus(entry: { cancelledAt: unknown; settledCents: number; amountCents: number; dueDate: string }, today: string) {
  const payment: FinanceStatus = entry.cancelledAt ? 'cancelled' : entry.settledCents === entry.amountCents ? 'settled'
    : entry.settledCents > 0 ? 'partial' : 'open';
  const pending = payment === 'partial' || payment === 'open';
  const overdue = pending && entry.dueDate < today;
  const due = !pending ? '' : overdue ? 'Vencido' : entry.dueDate === today ? 'Vence hoje' : 'A vencer';
  return { payment, due, overdue, label: [financeStatuses[payment], due].filter(Boolean).join(' · ') };
}

export function monthlyTitles(amount: number, date: Date, count: number, mode: 'single' | 'split' | 'repeat') {
  if (!Number.isInteger(count) || count < 1 || count > maxSeriesCount || (mode === 'split' && amount < count)) throw new Error('Confira a quantidade e o valor das parcelas.');
  const base = mode === 'split' ? Math.floor(amount / count) : amount;
  const remainder = mode === 'split' ? amount % count : 0;
  const rows = [];
  let dueDate = date;
  for (let index = 0; index < count; index++) {
    financeDate(taskDay(dueDate));
    rows.push({ dueDate, amountCents: base + (index < remainder ? 1 : 0) });
    dueDate = nextTaskOccurrence(date, 'monthly', addTaskDays(dueDate, 1))!;
  }
  return rows;
}

export function financeCsv(headers: string[], rows: string[][]) {
  const cell = (value: string) => `"${(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) && !/^-?\d+(?:,\d{2})?$/.test(value) ? "'" + value : value).replaceAll('"', '""')}"`;
  return '\uFEFF' + [headers, ...rows].map(row => row.map(cell).join(';')).join('\r\n') + '\r\n';
}
