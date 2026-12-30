import Link from 'next/link';
import Input from '../../components/ui/input';
import Button from '../../components/ui/button';
import type { PortalAccess } from '../../lib/portal-access';
import { portalPublications, portalReports, portalScope } from '../../lib/portal-data';
import { portalPath } from '../../lib/portal-policy';
import prisma from '../../lib/prisma';
import { operationalToday, taskDay } from '../../lib/task-template-plan';
import { portalNotificationSettings } from './customer-actions';
import { updatePortalProfileForm } from './identity-actions';
import { PortalForm } from './portal-forms';
import { dueReturns } from '../../lib/portal-groups';
import { portalPage } from '../../lib/portal-period';
import { formatDateBR } from '../../lib/date';
import { PortalEmpty, PortalPager, PortalTitle } from './portal-ui';

const stamp = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export async function PortalNotifications({ access, query = {} }: { access: PortalAccess; query?: Record<string, string | string[] | undefined> }) {
  const page = portalPage(query);
  const today = operationalToday();
  const since = new Date(today.getTime() - 30 * 86_400_000);
  const horizon = new Date(today.getTime() + 2 * 86_400_000);
  const [posts, leads, reports, returns] = access.notifications ? await Promise.all([
    access.grants.reads.includes('social') ? prisma.publication.findMany({ where: { ...portalPublications(access), status: { in: ['pending_approval', 'posted', 'published'] }, updatedAt: { gte: since } },
      orderBy: { updatedAt: 'desc' }, take: 20, select: { id: true, status: true, updatedAt: true } }) : [],
    access.grants.reads.includes('leads') ? prisma.capturedLead.findMany({ where: { ...portalScope(access), createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, createdAt: true } }) : [],
    access.grants.reads.includes('reports') ? prisma.clientPortalReport.findMany({ where: { ...portalReports(access, access.grants.reads), createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, createdAt: true } }) : [],
    access.grants.reads.includes('leads') ? dueReturns(access, horizon, page) : [],
  ]) : [[], [], [], []];
  const events = [
    ...posts.map(row => ({ key: `post/${row.id}`, date: row.updatedAt, label: row.status === 'pending_approval' ? 'Publicação aguardando aprovação' : 'Publicação realizada', href: `${portalPath(access.id, 'social')}/${encodeURIComponent(row.id)}` })),
    ...leads.map(row => ({ key: `lead/${row.id}`, date: row.createdAt, label: 'Novo lead recebido', href: `${portalPath(access.id, 'leads')}/${encodeURIComponent(row.id)}` })),
    ...reports.map(row => ({ key: `report/${row.id}`, date: row.createdAt, label: 'Relatório disponibilizado', href: `${portalPath(access.id, 'reports')}/${encodeURIComponent(row.id)}` })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 40);
  return <><PortalTitle title="Notificações" />
    <section className="portal-card"><PortalForm action={portalNotificationSettings.bind(null, access.id)} submit="Salvar preferência">
      <label className="flex gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={access.notifications} />Exibir notificações no portal</label>
    </PortalForm></section>
    {(returns.length > 0 || (access.notifications && access.grants.reads.includes('leads') && page > 1)) && <section className="portal-card space-y-3">
      <h2 className="font-semibold">Retornos pendentes</h2>
      <p className="text-sm text-foreground-muted">Vencidos, de hoje e dos próximos dois dias. Registre o contato no lead ou reagende o retorno.</p>
      <ul className="divide-y divide-border">{returns.slice(0, 20).map(row => {
        const day = taskDay(row.nextActionDate!);
        const late = day < taskDay(today);
        return <li key={row.id} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
          <Link prefetch={false} className="font-semibold text-primary hover:underline" href={`${portalPath(access.id, 'leads')}/${encodeURIComponent(row.id)}`}>{row.name}</Link>
          <span className={late ? 'text-danger' : 'text-foreground-muted'}>{late ? 'Vencido' : day === taskDay(today) ? 'Hoje' : 'Próximo'} · {formatDateBR(day)}</span>
        </li>;
      })}</ul>
      <PortalPager base={portalPath(access.id, 'avisos')} page={page} more={returns.length > 20} query={{}} />
    </section>}
    {!events.length ? <PortalEmpty>{access.notifications ? 'Nenhuma notificação recente.' : 'As notificações do portal estão desativadas.'}</PortalEmpty> :
      <section className="portal-card space-y-3">
        <h2 className="font-semibold">Avisos recentes</h2>
        <p className="text-sm text-foreground-muted">Exibimos até 40 avisos dos últimos 30 dias. Marcar todas como lidas inclui as notificações anteriores deste acesso, mesmo fora da lista. Isso não resolve pendências, conclui tarefas nem registra contatos.</p>
        <PortalForm action={portalNotificationSettings.bind(null, access.id)} submit="">
        <Button size="sm" variant="outline" name="read" value="on">Marcar todas como lidas</Button></PortalForm>
        <ul className="divide-y divide-border">{events.map(event => <li key={event.key} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <Link prefetch={false} className="font-semibold text-primary hover:underline" href={event.href}>{event.label}</Link>
          <span className="text-xs text-foreground-muted">{event.date <= new Date() && event.date > (access.notificationsSeenAt ?? since) ? 'Nova · ' : 'Lida · '}{stamp.format(event.date)}</span>
        </li>)}</ul></section>}
  </>;
}

export function PortalAccountView({ access }: { access: PortalAccess }) {
  return <><PortalTitle title="Minha conta" /><section className="portal-card max-w-xl space-y-3"><h2 className="font-semibold">Dados pessoais</h2>
    <PortalForm key={access.user.profileVersion} action={updatePortalProfileForm}>
      <input name="version" type="hidden" value={access.user.profileVersion} />
      <Input label="Nome completo" name="name" maxLength={160} defaultValue={access.user.name} required />
      <Input label="Telefone" name="phone" type="tel" maxLength={32} defaultValue={access.user.phone ?? ''} />
      <Input label="E-mail de acesso" value={access.user.email} readOnly />
    </PortalForm></section></>;
}
