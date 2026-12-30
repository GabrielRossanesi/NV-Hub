import { choiceLabel } from '../../../../lib/choice-label';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import ModuleUnavailable from '../../../../components/module-unavailable';
import { PageHeader } from '../../../../components/ui/page-header';
import prisma from '../../../../lib/prisma';
import { availableLead, availableLeadMember } from '../../../../lib/lead-follow-up-data';
import { contactChannels, leadHref, leadOrigin, leadQueueForClient, leadStages, type ContactChannel, type LeadStage } from '../../../../lib/lead-follow-up';
import { taskDay } from '../../../../lib/task-template-plan';
import { getCurrentDatabaseTenantContext } from '../../../../lib/tenant-context-actions';
import { getStageLabels, leadQuality, resolveCommercialStage } from '../../../../lib/portal-leads';
import LeadEditor from './lead-editor';

const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const pageSize = 30;

export default async function LeadDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ historico?: string }>;
}) {
  const [context, { id }, query] = await Promise.all([getCurrentDatabaseTenantContext(), params, searchParams]);
  if (!context?.features.clients) return <ModuleUnavailable title="Atendimento de leads" description="Este recurso exige acesso ao módulo de Clientes." />;
  if (!/^[a-z0-9-]{1,80}$/i.test(id)) notFound();
  const organizationId = context.organization.id;
  const canWrite = !context.supportMode && !!context.writableFeatures?.includes('clients');
  const lead = await prisma.capturedLead.findFirst({
    where: { id, ...availableLead(organizationId) },
    select: { id: true, name: true, email: true, phone: true, source: true, medium: true, gclid: true, fbclid: true,
      campaign: true, campaignId: true, createdAt: true, status: true, assignedUserId: true, assignedUser: { select: { name: true } },
      nextAction: true, nextActionDate: true, lastContactAt: true, version: true, portalStage: true, quality: true, lossReason: true, saleValue: true, convertedAt: true,
      client: { select: { id: true, companyName: true, portalStages: true } } },
  });
  if (!lead) notFound();
  const where = { organizationId, leadId: id };
  const page = typeof query.historico === 'string' && /^\d{1,5}$/.test(query.historico) ? Math.max(1, Number(query.historico)) : 1;
  const [members, activities] = await Promise.all([
    canWrite ? prisma.member.findMany({ where: availableLeadMember(organizationId), select: { userId: true, user: { select: { name: true } } }, orderBy: { user: { name: 'asc' } } }) : [],
    prisma.leadActivity.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize + 1 }),
  ]);
  return <div className="space-y-5">
    <Link href={leadQueueForClient(lead.client.id)} className="inline-flex items-center gap-2 rounded text-sm font-semibold text-primary hover:underline"><ArrowLeft className="size-4" aria-hidden="true" /> Fila de atendimento</Link>
    <PageHeader variant="operational" title={lead.name} className="break-words" description={lead.client.companyName} />
    <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-5">
        <section className="min-w-0 rounded-lg border border-border bg-surface p-4 sm:p-5">
          <h2 className="text-section-title font-semibold">Contato e origem</h2>
          <dl className="mt-3 grid gap-x-5 gap-y-3 text-sm sm:grid-cols-2">
            {[
              ['E-mail', lead.email || 'Não informado'], ['Telefone', lead.phone || 'Não informado'],
              ['Origem', [leadOrigin(lead), lead.medium].filter(Boolean).join(' · ')],
              ['Campanha', lead.campaign || lead.campaignId || 'Não informada'],
              ['Recebido em', dateTime.format(lead.createdAt)],
              ['Último contato', lead.lastContactAt ? dateTime.format(lead.lastContactAt) : 'Ainda não registrado'],
              ['Etapa no portal', lead.portalStage ? getStageLabels(lead.client.portalStages)[resolveCommercialStage(lead)] : null],
              ['Qualidade', lead.quality ? leadQuality[lead.quality as keyof typeof leadQuality] : null], ['Motivo da perda', lead.lossReason],
              ['Venda registrada (BRL)', lead.saleValue?.toFixed(2)], ['Conversão', lead.convertedAt && dateTime.format(lead.convertedAt)],
            ].filter(([, value]) => value).map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-caption text-foreground-muted">{label}</dt><dd className="break-words font-medium">{value}</dd></div>)}
          </dl>
        </section>
        <LeadEditor key={JSON.stringify([organizationId, id, lead.version])} workspaceId={organizationId} leadId={id} version={lead.version} canWrite={canWrite}
          initial={{ status: lead.status as LeadStage, assignedUserId: lead.assignedUserId ?? '', nextAction: lead.nextAction ?? '', nextActionDate: lead.nextActionDate ? taskDay(lead.nextActionDate) : '' }}
          assignedName={lead.assignedUser?.name ?? ''} members={members.map(member => ({ value: member.userId, label: choiceLabel(member.user.name, member.userId) }))} />
      </div>
      <section aria-labelledby="lead-history-title" className="min-w-0 self-start rounded-lg border border-border bg-surface">
        <h2 id="lead-history-title" className="border-b border-border px-5 py-4 text-section-title font-semibold">Histórico de atendimento</h2>
        {activities.length ? <ul className="divide-y divide-border">
          {activities.slice(0, pageSize).map(event => <li key={event.id} className="px-5 py-4">
            <div className="flex flex-wrap justify-between gap-1"><h3 className="text-sm font-semibold">{event.kind === 'contact' ? `Contato registrado · ${contactChannels[event.channel as ContactChannel]}` : 'Atendimento atualizado'}</h3>
              <time className="text-caption text-foreground-muted" dateTime={event.createdAt.toISOString()}>{dateTime.format(event.createdAt)}</time></div>
            <p className="mt-1 break-words text-caption text-foreground-muted">{event.actorName}</p>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm">{event.detail}</p>
          </li>)}
        </ul> : <p className="px-5 py-4 text-sm text-foreground-muted">Nenhuma atividade registrada nesta página.</p>}
        {(page > 1 || activities.length > pageSize) && <nav aria-label="Paginação do histórico" className="flex flex-wrap gap-4 border-t border-border px-5 py-3 text-sm font-semibold text-primary">
          {page > 1 && <Link href={`${leadHref(id)}?historico=${page - 1}`} className="hover:underline">Mais recentes</Link>}
          {activities.length > pageSize && <Link href={`${leadHref(id)}?historico=${page + 1}`} className="hover:underline">Mais antigas</Link>}
        </nav>}
        {page === 1 && !activities.length && <p className="border-t border-border px-5 py-4 text-caption text-foreground-muted">Lead recebido com a etapa {leadStages.new}.</p>}
      </section>
    </div>
  </div>;
}
