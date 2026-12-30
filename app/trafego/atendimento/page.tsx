import { choiceLabel } from '../../../lib/choice-label';
import { ArrowLeft, ArrowUpRight, Inbox } from 'lucide-react';
import Link from 'next/link';
import type { Prisma } from '@prisma/client';
import { PageHeader } from '../../../components/ui/page-header';
import Badge from '../../../components/ui/badge';
import Button from '../../../components/ui/button';
import EmptyState from '../../../components/ui/empty-state';
import Input from '../../../components/ui/input';
import MobileDisclosure from '../../../components/ui/mobile-disclosure';
import Select from '../../../components/ui/select';
import ModuleUnavailable from '../../../components/module-unavailable';
import { formatDateBR } from '../../../lib/date';
import { availableLead, availableLeadMember } from '../../../lib/lead-follow-up-data';
import { leadHref, leadOrigin, leadQueueHref, leadStages, openLeadStages, type LeadStage } from '../../../lib/lead-follow-up';
import prisma from '../../../lib/prisma';
import { operationalToday, taskDay } from '../../../lib/task-template-plan';
import { getSession } from '../../../lib/tenant';
import { getCurrentDatabaseTenantContext } from '../../../lib/tenant-context-actions';

const stageTone = { new: 'info', in_progress: 'default', qualified: 'warning', won: 'success', lost: 'muted' } as const;
const pageSize = 30;
const single = (value: string | string[] | undefined) => typeof value === 'string' ? value : '';
const linkStyle = 'rounded text-sm font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary';

export default async function LeadQueuePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [context, session, params] = await Promise.all([getCurrentDatabaseTenantContext(), getSession(), searchParams]);
  if (!context?.features.clients || !session) return <ModuleUnavailable title="Atendimento de leads" description="Este recurso exige acesso ao módulo de Clientes." />;
  const organizationId = context.organization.id;
  const today = operationalToday();
  const [clients, members] = await Promise.all([
    prisma.client.findMany({ where: { organizationId, archivedAt: null, status: { not: 'archived' } }, select: { id: true, companyName: true }, orderBy: { companyName: 'asc' } }),
    prisma.member.findMany({ where: availableLeadMember(organizationId), select: { userId: true, user: { select: { name: true } } }, orderBy: { user: { name: 'asc' } } }),
  ]);
  const activeMembers = new Set(members.map(member => member.userId));
  const requestedClient = single(params.cliente), requestedPerson = single(params.responsavel), requestedStage = single(params.etapa);
  const clientId = clients.some(client => client.id === requestedClient) ? requestedClient : '';
  const person = activeMembers.has(requestedPerson) || ['mine', 'unassigned'].includes(requestedPerson) ? requestedPerson : '';
  const stage = Object.hasOwn(leadStages, requestedStage) ? requestedStage : '';
  const search = single(params.busca).trim().slice(0, 120);
  const due = single(params.retorno);
  const requestedPage = /^\d{1,6}$/.test(single(params.pagina)) ? Math.max(1, Number(params.pagina)) : 1;
  const dueFilter: Prisma.CapturedLeadWhereInput = {
    status: { in: openLeadStages },
    nextActionDate: due === 'hoje' ? today : { lt: today },
  };
  const where: Prisma.CapturedLeadWhereInput = {
    ...availableLead(organizationId),
    clientId: clientId || undefined,
    status: stage || undefined,
    assignedUserId: person === 'unassigned' ? null : person === 'mine' ? session.user.id : person || undefined,
    AND: due === 'hoje' || due === 'atrasados' ? [dueFilter] : undefined,
    OR: search ? [
      { name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } },
      { phone: { contains: search } }, { campaign: { contains: search, mode: 'insensitive' } },
    ] : undefined,
  };
  const { total, page, rows } = await prisma.$transaction(async tx => {
    const total = await tx.capturedLead.count({ where });
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
    const rows = total ? await tx.capturedLead.findMany({
      where, skip: (page - 1) * pageSize, take: pageSize,
      orderBy: [{ nextActionDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true, name: true, status: true, source: true, gclid: true, fbclid: true, campaign: true, createdAt: true,
        nextAction: true, nextActionDate: true, assignedUserId: true, assignedUser: { select: { name: true } }, client: { select: { companyName: true } } },
    }) : [];
    return { total, page, rows };
  }, { isolationLevel: 'RepeatableRead' });
  const filtered = !!(clientId || person || stage || search || due === 'atrasados' || due === 'hoje');
  const href = (page: number) => {
    const query = new URLSearchParams({ cliente: clientId, responsavel: person, etapa: stage, busca: search, retorno: due, pagina: String(page) });
    for (const [key, value] of Array.from(query.entries())) if (!value) query.delete(key);
    return `${leadQueueHref}?${query}`;
  };
  return <div className="space-y-5">
    <Link href={clientId ? `/trafego?cliente=${encodeURIComponent(clientId)}` : '/trafego'} className={`inline-flex items-center gap-2 ${linkStyle}`}><ArrowLeft className="size-4" aria-hidden="true" /> Tráfego pago</Link>
    <PageHeader variant="operational" title="Atendimento de leads" description="Acompanhe os contatos capturados e organize o próximo retorno de cada lead." />
    <MobileDisclosure title="Filtros da fila" summary={filtered ? 'Filtros aplicados' : undefined} className="p-4" contentClassName="pt-3">
    <form key={JSON.stringify([clientId, person, stage, due, search])} action={leadQueueHref} method="get" className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <Input label="Buscar lead" name="busca" defaultValue={search} maxLength={120} placeholder="Nome, contato ou campanha" />
      <Select label="Cliente" name="cliente" defaultValue={clientId} placeholder="Todos os clientes" options={clients.map(client => ({ value: client.id, label: choiceLabel(client.companyName, client.id) }))} />
      <Select label="Etapa" name="etapa" defaultValue={stage} placeholder="Todas as etapas" options={Object.entries(leadStages).map(([value, label]) => ({ value, label }))} />
      <Select label="Responsável" name="responsavel" defaultValue={person} placeholder="Todos os responsáveis" options={[
        { value: 'mine', label: 'Meus leads' }, { value: 'unassigned', label: 'Sem responsável' },
        ...members.map(member => ({ value: member.userId, label: choiceLabel(member.user.name, member.userId) })),
      ]} />
      <Select label="Prazo de retorno" name="retorno" defaultValue={due} placeholder="Todos os prazos" options={[{ value: 'atrasados', label: 'Retornos vencidos' }, { value: 'hoje', label: 'Vencem hoje' }]} />
      <div className="flex flex-wrap items-center gap-3"><Button type="submit">Filtrar</Button>{filtered && <Link href={leadQueueHref} className={linkStyle}>Limpar filtros</Link>}</div>
    </form>
    </MobileDisclosure>
    <section aria-labelledby="lead-list-title" className="overflow-hidden rounded-lg border border-border bg-surface">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-4 sm:px-5">
        <h2 id="lead-list-title" className="text-section-title font-semibold">Fila de atendimento</h2>
        <p className="text-caption tabular-nums text-foreground-muted">{total} {total === 1 ? 'lead encontrado' : 'leads encontrados'}</p>
      </header>
      {rows.length ? <ul className="divide-y divide-border">{rows.map(row => {
        const date = row.nextActionDate ? taskDay(row.nextActionDate) : null;
        const late = !!row.nextActionDate && row.nextActionDate < today;
        const owner = row.assignedUserId ? activeMembers.has(row.assignedUserId) ? row.assignedUser?.name : 'Responsável indisponível' : null;
        return <li key={row.id} className="grid min-w-0 gap-2 px-4 py-4 text-sm sm:grid-cols-[1.3fr_1fr] sm:px-5 xl:grid-cols-[1.25fr_1fr_1.1fr_auto] xl:items-center">
          <div className="min-w-0">
            <h3 className="break-words font-semibold"><Link className="hover:text-primary hover:underline" href={leadHref(row.id)}>{row.name}</Link></h3>
            <p className="mt-1 break-words text-caption text-foreground-muted">{row.client.companyName} · {leadOrigin(row)}{row.campaign ? ` · ${row.campaign}` : ''}</p>
          </div>
          <div><Badge variant={stageTone[row.status as LeadStage]}>{leadStages[row.status as LeadStage]}</Badge><p className="mt-1 break-words text-caption text-foreground-muted">{owner || 'Sem responsável'}</p></div>
          <p className="min-w-0 break-words">{date ? <><time dateTime={date} className={late ? 'font-semibold text-danger' : 'font-medium'}>{late ? 'Vencido · ' : ''}{formatDateBR(date)}</time><span className="mt-0.5 block text-caption text-foreground-muted">{row.nextAction}</span></> : <span className="text-foreground-muted">Sem retorno marcado</span>}</p>
          <Link href={leadHref(row.id)} className={`inline-flex w-fit items-center gap-1 ${linkStyle}`} aria-label={`Abrir atendimento de ${row.name}`}>Abrir <ArrowUpRight className="size-4" aria-hidden="true" /></Link>
        </li>;
      })}</ul> : <div className="p-5"><EmptyState compact icon={<Inbox className="size-5" />} title={filtered ? 'Nenhum lead com estes filtros' : 'Nenhum lead capturado'}
        description={filtered ? 'Altere os filtros para consultar outros contatos.' : 'Os contatos enviados pelos formulários integrados aparecem aqui.'} /></div>}
      {total > pageSize && <nav aria-label="Paginação de leads" className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
        <span className="text-caption text-foreground-muted">Página {page} de {Math.ceil(total / pageSize)}</span>
        <div className="flex gap-4">{page > 1 && <Link className={linkStyle} href={href(page - 1)}>Anterior</Link>}{page * pageSize < total && <Link className={linkStyle} href={href(page + 1)}>Próxima</Link>}</div>
      </nav>}
    </section>
  </div>;
}
