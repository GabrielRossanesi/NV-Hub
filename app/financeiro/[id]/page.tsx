import { choiceLabel } from '../../../lib/choice-label';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Badge from '../../../components/ui/badge';
import { PageHeader } from '../../../components/ui/page-header';
import ModuleUnavailable from '../../../components/module-unavailable';
import { formatDateBR } from '../../../lib/date';
import prisma from '../../../lib/prisma';
import { operationalToday, taskDay } from '../../../lib/task-template-plan';
import { financeAmount, financeKinds, financeMethods, financeMoney, financeStatus, type FinanceKind } from '../../../lib/tenant-finance';
import { getCurrentDatabaseTenantContext } from '../../../lib/tenant-context-actions';
import TitleForm from '../title-form';
import PaymentControls from './payment-controls';

const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const auditLabels: Record<string, string> = {
  FINANCIAL_TITLE_CREATED: 'Lançamento cadastrado', FINANCIAL_TITLE_UPDATED: 'Lançamento editado', FINANCIAL_TITLE_CANCELLED: 'Lançamento cancelado',
  FINANCIAL_SETTLEMENT_RECORDED: 'Baixa registrada', FINANCIAL_SETTLEMENT_REVERSED: 'Baixa estornada',
};
const tones = { open: 'muted', overdue: 'danger', partial: 'info', settled: 'success', cancelled: 'muted' } as const;
const linkStyle = 'rounded text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary';
const section = 'min-w-0 overflow-hidden rounded-lg border border-border bg-surface';
const pageSize = 25;

export default async function FinanceTitlePage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ editar?: string; baixas?: string }>;
}) {
  const [context, { id }, query] = await Promise.all([getCurrentDatabaseTenantContext(), params, searchParams]);
  if (!context?.features.financial) return <ModuleUnavailable title="Financeiro" description="Este lançamento exige acesso ao Financeiro." />;
  if (!/^[a-z0-9-]{1,80}$/i.test(id)) notFound();
  const workspaceId = context.organization.id;
  const canWrite = !!context.writableFeatures?.includes('financial');
  const title = await prisma.financialTitle.findFirst({ where: { id, organizationId: workspaceId },
    include: { client: context.features.clients ? { select: { id: true, companyName: true } } : false } });
  if (!title) notFound();
  const today = taskDay(operationalToday());
  const due = taskDay(title.dueDate);
  const canEdit = canWrite && !title.cancelledAt && !title.settledCents;
  const editing = canEdit && query.editar === '1';
  const page = typeof query.baixas === 'string' && /^\d{1,6}$/.test(query.baixas) ? Math.max(1, Number(query.baixas)) : 1;
  const href = `/financeiro/${id}`;

  if (editing) {
    const clients = context.features.clients ? await prisma.client.findMany({ where: { organizationId: workspaceId, archivedAt: null, status: { not: 'archived' } },
      select: { id: true, companyName: true }, orderBy: { companyName: 'asc' } }) : [];
    return <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader variant="operational" title="Editar lançamento" description={title.title} />
      <TitleForm key={title.version} workspaceId={workspaceId} clients={clients.map(client => ({ value: client.id, label: choiceLabel(client.companyName, client.id) }))}
        today={today} entry={{ id, version: title.version }}
        initial={{ kind: title.kind, title: title.title, category: title.category, counterparty: title.counterparty ?? '', clientId: title.clientId ?? '',
          amount: financeAmount(title.amountCents), due, notes: title.notes ?? '' }} />
    </div>;
  }
  const [settlements, audit] = await Promise.all([
    prisma.financialSettlement.findMany({ where: { organizationId: workspaceId, titleId: id }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize, take: pageSize + 1 }),
    prisma.auditLog.findMany({ where: { organizationId: workspaceId, OR: [
      { target: id, action: { in: ['FINANCIAL_TITLE_CREATED', 'FINANCIAL_TITLE_UPDATED', 'FINANCIAL_TITLE_CANCELLED'] } },
      ...(title.seriesId && title.seriesId !== id ? [{ target: title.seriesId, action: 'FINANCIAL_TITLE_CREATED' }] : []),
    ] },
      select: { id: true, createdAt: true, action: true, userId: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 30 }),
  ]);
  const actorIds = [...new Set([...settlements.flatMap(row => [row.recordedBy, row.reversedBy]), ...audit.map(row => row.userId)].filter((v): v is string => !!v))];
  // Only display names of known participants in this workspace.
  const actors = actorIds.length ? await prisma.member.findMany({ where: { organizationId: workspaceId, userId: { in: actorIds } },
    select: { userId: true, user: { select: { name: true } } } }) : [];
  const author = new Map(actors.map(actor => [actor.userId, actor.user.name]));
  const remaining = title.cancelledAt ? 0 : title.amountCents - title.settledCents;
  const status = financeStatus({ ...title, dueDate: due }, today);

  return <div className="space-y-5">
    <Link href={`/financeiro?mes=${due.slice(0, 7)}`} className={`inline-flex items-center gap-2 ${linkStyle}`}><ArrowLeft className="size-4" aria-hidden="true" /> Financeiro</Link>
    <PageHeader variant="operational" title={title.title} className="break-words" description={`${financeKinds[title.kind as FinanceKind]} · ${title.category}`}
      actions={<Badge variant={tones[status.overdue ? 'overdue' : status.payment]}>{status.label}</Badge>} />
    <div className="grid gap-5 xl:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
      <div className="space-y-5">
        <section aria-labelledby="finance-title-summary" className={`${section} space-y-4 p-5`}>
          <h2 id="finance-title-summary" className="text-section-title font-semibold">Resumo do lançamento</h2>
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            {[
              ['Valor do lançamento', financeMoney(title.amountCents)], ['Saldo em aberto', financeMoney(remaining)],
              ['Total baixado', financeMoney(title.settledCents)], ['Vencimento', formatDateBR(due)],
              ['Cliente ou fornecedor', title.counterparty || title.client?.companyName || 'Sem contraparte'],
              ...(title.seriesCount ? [['Série', `${title.seriesIndex} de ${title.seriesCount}`]] : []),
            ].map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-caption text-foreground-muted">{label}</dt><dd className="mt-1 break-words font-semibold tabular-nums">{value}</dd></div>)}
          </dl>
          {title.client && <Link href={`/clientes/${title.client.id}`} className={linkStyle}>Abrir cadastro do cliente</Link>}
          {title.notes && <p className="whitespace-pre-wrap break-words text-sm text-foreground-muted">{title.notes}</p>}
          {title.cancelReason && <p className="rounded-md bg-surface-subtle p-3 text-sm text-foreground-muted">Cancelamento · {title.cancelReason}</p>}
          {canWrite && !title.cancelledAt && <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
            <PaymentControls key={title.version} workspaceId={workspaceId} titleId={id} version={title.version} today={today} remaining={remaining} canCancel={canEdit} />
            {canEdit && <Link href={href + '?editar=1'} className={linkStyle}>Editar lançamento</Link>}
          </div>}
        </section>
        <section aria-labelledby="finance-title-audit" className={section}>
          <h2 id="finance-title-audit" className="border-b border-border p-4 text-section-title font-semibold">Histórico do lançamento</h2>
          {audit.length ? <ul className="divide-y divide-border">{audit.map(event => <li key={event.id} className="px-4 py-3 text-sm">
            <p className="font-medium">{auditLabels[event.action]}</p><p className="mt-0.5 text-caption text-foreground-muted">{author.get(event.userId ?? '') || 'Usuário indisponível'} · {dateTime.format(event.createdAt)}</p>
          </li>)}</ul> : <p className="p-4 text-sm text-foreground-muted">Nenhuma alteração registrada.</p>}
        </section>
      </div>
      <section aria-labelledby="finance-settlements" className={`${section} self-start`}>
        <h2 id="finance-settlements" className="border-b border-border p-4 text-section-title font-semibold">Baixas e estornos</h2>
        {settlements.length ? <ul className="divide-y divide-border">{settlements.slice(0, pageSize).map(row => <li key={row.id} className="space-y-2 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold tabular-nums">{financeMoney(row.amountCents)}</p>
            <Badge variant={row.reversedAt ? 'muted' : 'success'}>{row.reversedAt ? 'Estornada' : 'Registrada'}</Badge></div>
          <p className="break-words text-sm text-foreground-muted">{formatDateBR(taskDay(row.date))} · {financeMethods[row.method as keyof typeof financeMethods]} · {author.get(row.recordedBy) || 'Usuário indisponível'}</p>
          {row.reference && <p className="break-words text-sm">{row.reference}</p>}
          {row.reversedAt && <p className="break-words rounded-md bg-surface-subtle p-2 text-sm text-foreground-muted">{row.reversalReason} · {author.get(row.reversedBy ?? '') || 'Usuário indisponível'} · {dateTime.format(row.reversedAt)}</p>}
          {!row.reversedAt && canWrite && <PaymentControls key={title.version} workspaceId={workspaceId} titleId={id} version={title.version} today={today}
            remaining={remaining} reversal={{ id: row.id, amountCents: row.amountCents }} />}
        </li>)}</ul> : <p className="p-4 text-sm text-foreground-muted">Nenhuma baixa registrada nesta página.</p>}
        {(page > 1 || settlements.length > pageSize) && <nav aria-label="Paginação de baixas" className="flex flex-wrap gap-4 border-t border-border p-4">
          {page > 1 && <Link href={`${href}?baixas=${page - 1}`} className={linkStyle}>Mais recentes</Link>}
          {settlements.length > pageSize && <Link href={`${href}?baixas=${page + 1}`} className={linkStyle}>Mais antigas</Link>}
        </nav>}
      </section>
    </div>
  </div>;
}
