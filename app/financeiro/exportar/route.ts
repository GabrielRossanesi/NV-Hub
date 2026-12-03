import prisma from '../../../lib/prisma';
import { getCurrentDatabaseTenantContext } from '../../../lib/tenant-context-actions';
import { formatDateBR } from '../../../lib/date';
import { operationalToday, taskDay } from '../../../lib/task-template-plan';
import { financeAmount, financeCsv, financeFilters, financeKinds, financeMethods, financePeriod, financeStatus, financeStatuses, type FinanceKind } from '../../../lib/tenant-finance';
import { financeTitleSelect, financeTitleWhere } from '../../../lib/tenant-finance-data';

const maxRows = 20_000;
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const limited = () => new Response('O período excede o limite de exportação. Selecione um mês ou restrinja os filtros.', { status: 413, headers });

export async function GET(request: Request) {
  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.financial) return new Response('Financeiro indisponível.', { status: 403, headers });
  const organizationId = context.organization.id;
  const today = operationalToday();
  const todayKey = taskDay(today);
  const params = new URL(request.url).searchParams;
  const filters = financeFilters(Object.fromEntries(params), todayKey);
  const movements = params.get('arquivo') === 'baixas';
  const month = filters.month === 'todos' && movements ? todayKey.slice(0, 7) : filters.month;
  let csv: string;
  if (movements) {
    const { start, end } = financePeriod(month);
    const rows = await prisma.financialSettlement.findMany({
      where: { organizationId, date: { gte: start, lt: end }, reversedAt: null },
      select: { date: true, method: true, amountCents: true, reference: true, title: { select: { title: true, kind: true, category: true } } },
      orderBy: [{ date: 'asc' }, { id: 'asc' }], take: maxRows + 1,
    });
    if (rows.length > maxRows) return limited();
    csv = financeCsv(['Data efetiva', 'Lançamento', 'Movimento', 'Categoria', 'Meio', 'Valor (BRL)', 'Referência'], rows.map(row => [
      formatDateBR(taskDay(row.date)), row.title.title, row.title.kind === 'receivable' ? 'Recebimento' : 'Pagamento', row.title.category,
      financeMethods[row.method as keyof typeof financeMethods], financeAmount(row.amountCents), row.reference ?? '',
    ]));
  } else {
    const rows = await prisma.financialTitle.findMany({ where: financeTitleWhere(organizationId, filters, today), select: financeTitleSelect,
      orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: maxRows + 1 });
    if (rows.length > maxRows) return limited();
    csv = financeCsv(['Descrição', 'Tipo', 'Categoria', 'Cliente ou fornecedor', 'Vencimento', 'Valor (BRL)', 'Baixado (BRL)', 'Em aberto (BRL)', 'Situação'], rows.map(row => {
      const due = taskDay(row.dueDate);
      return [row.title, financeKinds[row.kind as FinanceKind], row.category, row.counterparty ?? '', formatDateBR(due),
        financeAmount(row.amountCents), financeAmount(row.settledCents), financeAmount(row.cancelledAt ? 0 : row.amountCents - row.settledCents),
        financeStatuses[financeStatus({ ...row, dueDate: due }, todayKey)]];
    }));
  }
  return new Response(csv, { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="financeiro-${movements ? 'baixas' : 'lancamentos'}-${month}.csv"` } });
}
