import { ArrowLeft, Columns3, List, Search } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import Select from '../../components/ui/select';
import Textarea from '../../components/ui/textarea';
import type { PortalAccess } from '../../lib/portal-access';
import { portalScope } from '../../lib/portal-data';
import { commercialStageKeys, getStageLabels, leadQuality, resolveCommercialStage } from '../../lib/portal-leads';
import { leadOrigin } from '../../lib/lead-follow-up';
import { portalPage, portalParam } from '../../lib/portal-period';
import { portalPath } from '../../lib/portal-policy';
import prisma from '../../lib/prisma';
import { taskDay } from '../../lib/task-template-plan';
import { savePortalLead } from './customer-actions';
import { PortalForm } from './portal-forms';
import { PortalEmpty, PortalPager, PortalTitle } from './portal-ui';

const timestamp = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const buttonLink = 'inline-flex min-h-10 items-center gap-2 rounded-md border border-border bg-surface px-3 text-sm font-semibold text-primary hover:bg-surface-subtle';
import { leadRows } from '../../lib/portal-groups';
type Query = Record<string, string | string[] | undefined>;

export async function PortalLeadsList({ access, query }: { access: PortalAccess; query: Query }) {
  const page = portalPage(query), kanban = portalParam(query, 'view') === 'kanban', search = portalParam(query, 'q').trim().slice(0, 100);
  const labels = getStageLabels(access.client.portalStages);
  const base = portalPath(access.id, 'leads');
  const { list, more, columns, selected } = await leadRows(access, search, page, kanban, kanban ? '' : portalParam(query, 'stage'));
  const rowContent = (lead: typeof list[number]) => <><Link prefetch={false} href={`${base}/${encodeURIComponent(lead.id)}`} className="break-words font-semibold text-primary hover:underline">{lead.name}</Link>
    <p className="break-words text-xs text-foreground-muted">{leadOrigin(lead)}{lead.campaign ? ` / ${lead.campaign}` : ''}</p>
    <time className="text-xs text-foreground-muted" dateTime={lead.createdAt.toISOString()}>{timestamp.format(lead.createdAt)}</time></>;
  return <><PortalTitle title="Leads"><nav aria-label="Visualização dos leads" className="portal-view-options">
    <Link aria-current={!kanban ? 'page' : undefined} prefetch={false} href={`${base}?${new URLSearchParams({ ...(search ? { q: search } : {}) })}`}><List size={16} aria-hidden="true" />Lista</Link>
    <Link aria-current={kanban ? 'page' : undefined} prefetch={false} href={`${base}?${new URLSearchParams({ view: 'kanban', ...(search ? { q: search } : {}) })}`}><Columns3 size={16} aria-hidden="true" />Kanban</Link>
  </nav></PortalTitle>
    <form method="get" className="portal-card portal-toolbar portal-lead-search"><input type="hidden" name="view" value={kanban ? 'kanban' : 'list'} />
      <Input label="Nome ou campanha" name="q" defaultValue={search} maxLength={100} />
      {!kanban && <Select name="stage" label="Etapa" defaultValue={selected ?? ''} options={[{ value: '', label: 'Todas' }, ...commercialStageKeys.map(value => ({ value, label: labels[value] }))]} />}
      <Button type="submit" className="gap-2"><Search size={16} aria-hidden="true" />Buscar</Button>
    </form>
    {!list.length ? <PortalEmpty>{!kanban && page > 1 ? 'Fim da lista. Volte à página anterior.' : 'Nenhum lead corresponde aos filtros.'}</PortalEmpty> : kanban ?
      <div className="portal-scroll grid auto-cols-[minmax(13rem,1fr)] grid-flow-col gap-3 overflow-x-auto pb-3" role="region" aria-label="Kanban de leads" tabIndex={0}>
        {columns.map(({ stage, count }) => <section key={stage} className="portal-subtle rounded-lg p-3"><h2 className="mb-2 text-sm font-semibold">{labels[stage]} ({count})</h2>
          <ul className="space-y-2">{list.filter(lead => resolveCommercialStage(lead) === stage).map(lead => <li key={lead.id} className="space-y-1 rounded bg-surface p-3">{rowContent(lead)}</li>)}</ul>
          {count > 5 && <Link prefetch={false} className="text-sm font-semibold text-primary hover:underline" href={`${base}?${new URLSearchParams({ stage, q: search })}`}>Ver todos ({count})</Link>}
        </section>)}
      </div> : <ul className="portal-lead-list divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
        {list.map(lead => <li key={lead.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
          <div className="min-w-0 space-y-1">{rowContent(lead)}</div><span className="portal-stage">{labels[resolveCommercialStage(lead)]}</span>
        </li>)}
      </ul>}
    {!kanban && <PortalPager base={base} page={page} more={more} query={query} />}
  </>;
}

export async function PortalLeadDetail({ access, id }: { access: PortalAccess; id: string }) {
  const where = { ...portalScope(access), id };
  const lead = await prisma.capturedLead.findFirst({ where, select: { id: true, name: true, email: true, phone: true, source: true, medium: true, gclid: true, fbclid: true, campaign: true,
    createdAt: true, status: true, portalStage: true, quality: true, version: true, saleValue: true, lossReason: true, convertedAt: true, nextAction: true, nextActionDate: true, lastContactAt: true,
    assignedUser: { select: { name: true } }, activities: { where: { organizationId: access.organizationId, visibleInPortal: true }, orderBy: { createdAt: 'desc' }, take: 20,
      select: { id: true, detail: true, actorName: true, createdAt: true } } } });
  if (!lead) notFound();
  const labels = getStageLabels(access.client.portalStages);
  const digits = lead.phone?.replace(/\D/g, '') ?? '';
  const whatsapp = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  return <><PortalTitle title={lead.name}><Link className={buttonLink} href={portalPath(access.id, 'leads')}><ArrowLeft size={16} aria-hidden="true" />Voltar aos leads</Link></PortalTitle>
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="portal-card space-y-3"><h2 className="font-semibold">Contato e atendimento</h2>
        <dl className="grid gap-3 sm:grid-cols-2">{Object.entries({
          Telefone: lead.phone, 'E-mail': lead.email, Origem: leadOrigin(lead), Canal: lead.medium, Campanha: lead.campaign, Responsável: lead.assignedUser?.name,
          Entrada: timestamp.format(lead.createdAt), Etapa: labels[resolveCommercialStage(lead)], Classificação: lead.quality ? leadQuality[lead.quality as keyof typeof leadQuality] : null,
          'Próximo contato': lead.nextActionDate ? `${taskDay(lead.nextActionDate).split('-').reverse().join('/')} · ${lead.nextAction}` : null,
          'Último contato': lead.lastContactAt && timestamp.format(lead.lastContactAt), 'Motivo da perda': lead.lossReason,
          'Valor da venda (BRL)': lead.saleValue?.toFixed(2), Conversão: lead.convertedAt && timestamp.format(lead.convertedAt),
        }).filter(([, value]) => value).map(([label, value]) => <div key={label}><dt className="text-xs text-foreground-muted">{label}</dt><dd className="break-words text-sm">{value}</dd></div>)}</dl>
        {/^\d{11,15}$/.test(whatsapp) && <a className="inline-block text-sm font-semibold text-primary hover:underline" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer">Abrir WhatsApp</a>}
      </section>
      {access.grants.editLeads && <section className="portal-card space-y-3"><h2 className="font-semibold">Atualizar atendimento</h2>
        <PortalForm key={lead.version} action={savePortalLead.bind(null, access.id, id)}>
          <input type="hidden" name="version" value={lead.version} />
          <Select label="Etapa" name="stage" defaultValue={resolveCommercialStage(lead)} options={commercialStageKeys.map(value => ({ value, label: labels[value] }))} />
          <Select label="Qualidade do contato" name="quality" defaultValue={lead.quality ?? ''} placeholder="Sem classificação" options={Object.entries(leadQuality).map(([value, label]) => ({ value, label }))} />
          <label className="flex gap-2 text-sm"><input name="contact" type="checkbox" />Consegui falar com o lead</label>
          <p className="text-xs text-foreground-muted">Ao confirmar o contato, o retorno atual será encerrado. Para agendar outro, altere a data ou a descrição.</p>
          <Textarea label="Nova observação" name="note" rows={3} maxLength={2000} />
          <Input label="Motivo da perda (se perdido)" name="lossReason" defaultValue={lead.lossReason ?? ''} maxLength={240} />
          <Input label="Valor da venda em BRL (se convertido)" name="saleValue" inputMode="decimal" defaultValue={lead.saleValue?.toFixed(2) ?? ''} maxLength={16} />
          <Input label="Próximo contato" name="nextDate" type="date" defaultValue={lead.nextActionDate ? taskDay(lead.nextActionDate) : ''} />
          <Input label="Descrição do próximo contato" name="nextAction" defaultValue={lead.nextAction ?? ''} maxLength={240} />
        </PortalForm>
      </section>}
    <section className={`portal-card ${access.grants.editLeads ? 'lg:col-span-2' : ''}`}><h2 className="font-semibold">Atividades no portal</h2>{lead.activities.length ?
      <ul className="mt-3 divide-y divide-border">{lead.activities.map(activity => <li key={activity.id} className="space-y-1 py-3"><p className="text-xs text-foreground-muted">{activity.actorName} · {timestamp.format(activity.createdAt)}</p><p className="whitespace-pre-wrap break-words text-sm">{activity.detail}</p></li>)}</ul>
      : <p className="mt-2 text-sm text-foreground-muted">Nenhuma atividade registrada no portal.</p>}</section>
    </div>
  </>;
}
