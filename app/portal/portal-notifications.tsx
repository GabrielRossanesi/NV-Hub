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
import { PortalEmpty, PortalTitle } from './portal-ui';

const stamp = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export async function PortalNotifications({ access }: { access: PortalAccess }) {
  const today = operationalToday();
  const since = new Date(today.getTime() - 30 * 86_400_000);
  const horizon = new Date(today.getTime() + 2 * 86_400_000);
  const [posts, leads, reports] = access.notifications ? await Promise.all([
    access.grants.reads.includes('social') ? prisma.publication.findMany({ where: { ...portalPublications(access), status: { in: ['pending_approval', 'posted', 'published'] }, updatedAt: { gte: since } },
      orderBy: { updatedAt: 'desc' }, take: 20, select: { id: true, status: true, updatedAt: true } }) : [],
    access.grants.reads.includes('leads') ? prisma.capturedLead.findMany({ where: { ...portalScope(access), OR: [{ createdAt: { gte: since } }, { nextActionDate: { gte: today, lte: horizon } }] },
      orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, createdAt: true, nextActionDate: true } }) : [],
    access.grants.reads.includes('reports') ? prisma.clientPortalReport.findMany({ where: { ...portalReports(access, access.grants.reads), createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, createdAt: true } }) : [],
  ]) : [[], [], []];
  const events = [
    ...posts.map(row => ({ key: `post/${row.id}`, date: row.updatedAt, label: row.status === 'pending_approval' ? 'Publicação aguardando aprovação' : 'Publicação realizada', href: `${portalPath(access.id, 'social')}/${encodeURIComponent(row.id)}` })),
    ...leads.flatMap(row => {
      const href = `${portalPath(access.id, 'leads')}/${encodeURIComponent(row.id)}`;
      const recent = row.createdAt >= since ? [{ key: `lead/${row.id}`, date: row.createdAt, label: 'Novo lead recebido', href }] : [];
      if (row.nextActionDate && row.nextActionDate >= today && row.nextActionDate <= horizon) recent.push({ key: `due/${row.id}`,
        date: new Date(`${taskDay(row.nextActionDate)}T08:00:00-03:00`), label: 'Retorno comercial próximo', href });
      return recent;
    }),
    ...reports.map(row => ({ key: `report/${row.id}`, date: row.createdAt, label: 'Relatório disponibilizado', href: `${portalPath(access.id, 'reports')}/${encodeURIComponent(row.id)}` })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime()).slice(0, 40);
  return <><PortalTitle title="Notificações" />
    <section className="portal-card"><PortalForm action={portalNotificationSettings.bind(null, access.id)} submit="Salvar preferência">
      <label className="flex gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={access.notifications} />Exibir notificações no portal</label>
    </PortalForm></section>
    {!events.length ? <PortalEmpty>{access.notifications ? 'Nenhuma notificação recente.' : 'As notificações do portal estão desativadas.'}</PortalEmpty> :
      <section className="portal-card space-y-3"><PortalForm action={portalNotificationSettings.bind(null, access.id)} submit="">
        <Button size="sm" variant="outline" name="read" value="on">Marcar como lidas</Button></PortalForm>
        <ul className="divide-y divide-border">{events.map(event => <li key={event.key} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
          <Link prefetch={false} className="font-semibold text-primary hover:underline" href={event.href}>{event.label}</Link>
          <span className="text-xs text-foreground-muted">{event.date <= new Date() && event.date > (access.notificationsSeenAt ?? since) ? 'Nova · ' : ''}{stamp.format(event.date)}</span>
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
