import Link from 'next/link';
import { notFound } from 'next/navigation';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import Textarea from '../../components/ui/textarea';
import { civilDate } from '../../lib/civil-date';
import { formatDateBR } from '../../lib/date';
import type { PortalAccess } from '../../lib/portal-access';
import { portalPublications, publicationMedia } from '../../lib/portal-data';
import { portalPage, portalParam } from '../../lib/portal-period';
import { portalPath } from '../../lib/portal-policy';
import prisma from '../../lib/prisma';
import { operationalToday, taskDay } from '../../lib/task-template-plan';
import { decidePortalPublication } from './customer-actions';
import { PortalForm } from './portal-forms';
import { PortalEmpty, PortalPager, PortalTitle } from './portal-ui';

const labels: Record<string, string> = { pending_approval: 'Aguardando aprovação', approved: 'Aprovada', changes_requested: 'Ajustes solicitados', scheduled: 'Programada', in_production: 'Em produção', posted: 'Publicada', published: 'Publicada' };
const networks: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', tiktok: 'TikTok', google_business: 'Perfil da Empresa no Google', other: 'Outra rede' };
type Query = Record<string, string | string[] | undefined>;
const pageSize = 28;

function period(query: Query) {
  const mode = portalParam(query, 'view');
  let start = operationalToday();
  try { start = civilDate(portalParam(query, 'date')); } catch { /* Open the current calendar by default. */ }
  if (mode === 'week') {
    start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    return { mode, start: taskDay(start), end: taskDay(end), days: 7, offset: 0 };
  }
  start.setUTCDate(1);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { mode: mode === 'list' ? mode : 'month', start: taskDay(start), end: taskDay(end), days: end.getUTCDate(), offset: (start.getUTCDay() + 6) % 7 };
}

export async function PortalSocialList({ access, query }: { access: PortalAccess; query: Query }) {
  const range = period(query), page = portalPage(query), base = portalPath(access.id, 'social');
  const rows = await prisma.publication.findMany({ where: { ...portalPublications(access), scheduledDate: { gte: range.start, lte: range.end } },
    select: { id: true, caption: true, scheduledDate: true, status: true, platform: true }, orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }],
    skip: (page - 1) * pageSize, take: pageSize + 1 });
  const records = rows.slice(0, pageSize);
  const item = (row: typeof records[number], compact = false) => <li key={row.id} className={compact ? 'rounded bg-surface p-2 text-xs' : 'space-y-1 px-4 py-3 text-sm'}>
    <Link prefetch={false} href={`${base}/${encodeURIComponent(row.id)}`} className="line-clamp-2 wrap-anywhere font-semibold text-primary hover:underline">{row.caption}</Link>
    <p className="text-xs text-foreground-muted">{!compact && `${formatDateBR(row.scheduledDate)} · `}{networks[row.platform] || row.platform} · {labels[row.status]}</p>
  </li>;
  return <><PortalTitle title="Publicações" />
    <form method="get" className="portal-card flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-sm font-medium">Visualização<select name="view" defaultValue={range.mode} className="min-h-10 rounded border border-input bg-surface px-2"><option value="month">Calendário mensal</option><option value="week">Calendário semanal</option><option value="list">Lista</option></select></label>
      <Input label="Data de referência" type="date" name="date" defaultValue={range.start} required /><Button>Consultar</Button>
    </form>
    {!records.length ? <PortalEmpty>Nenhuma publicação compartilhada neste período.</PortalEmpty> : range.mode === 'list' ?
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">{records.map(record => item(record))}</ul> :
      <div className="portal-scroll overflow-x-auto pb-2" role="region" aria-label="Calendário de publicações" tabIndex={0}>
        <div className="grid min-w-[42rem] grid-cols-7 gap-1">
          {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(label => <p key={label} className="py-1 text-xs font-semibold text-foreground-muted">{label}</p>)}
          {Array.from({ length: range.offset }, (_, index) => <div key={`before-${index}`} />)}
          {Array.from({ length: range.days }, (_, index) => {
            const date = civilDate(range.start); date.setUTCDate(date.getUTCDate() + index);
            return <section key={index} className="min-h-20 rounded border border-border bg-surface-subtle p-2"><h2 className="mb-1 text-xs font-medium">{date.getUTCDate()}</h2>
              <ul className="space-y-1">{records.filter(row => row.scheduledDate === taskDay(date)).map(row => item(row, true))}</ul></section>;
          })}
        </div>
      </div>}
    <PortalPager base={base} page={page} more={rows.length > pageSize} query={{ ...query, view: range.mode, date: range.start }} />
    <PortalEmpty>As métricas orgânicas serão exibidas quando houver uma integração com dados disponíveis.</PortalEmpty>
  </>;
}

export async function PortalPublicationDetail({ access, id }: { access: PortalAccess; id: string }) {
  const row = await prisma.publication.findFirst({ where: { ...portalPublications(access), id }, select: { id: true, caption: true, scheduledDate: true, status: true,
    platform: true, imageUrl: true, images: true, clientComments: true } });
  if (!row) notFound();
  const history = await prisma.auditLog.findMany({ where: { organizationId: access.organizationId, target: id, OR: [
    { action: { startsWith: 'PUBLIC_APPROVAL_' } }, { action: { startsWith: 'CLIENT_PORTAL_PUBLICATION_' }, details: { path: ['clientId'], equals: access.clientId } },
  ] }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, action: true, createdAt: true, details: true } });
  return <><PortalTitle title="Detalhes da publicação"><Link className="text-sm font-semibold text-primary hover:underline" href={portalPath(access.id, 'social')}>Voltar às publicações</Link></PortalTitle>
    <section className="portal-card space-y-4"><p className="text-sm text-foreground-muted">{formatDateBR(row.scheduledDate)} · {networks[row.platform] || row.platform} · {labels[row.status]}</p>
      <div className="grid gap-3 sm:grid-cols-2">{publicationMedia(row).map((media, index) => media.type === 'video' ?
        // Captions belong to the source asset. The publication legend remains available below.
        <video key={media.index} controls preload="none" className="max-h-80 w-full rounded bg-surface-subtle" src={media.url} /> :
        // eslint-disable-next-line @next/next/no-img-element
        <img key={media.index} className="max-h-80 w-full rounded bg-surface-subtle object-contain" loading="lazy" alt={`Mídia ${index + 1} da publicação`} referrerPolicy="no-referrer"
          src={media.url.startsWith('data:') ? `/api/portal/${encodeURIComponent(access.id)}/media/${encodeURIComponent(id)}/${media.index}` : media.url} />)}</div>
      <p className="whitespace-pre-wrap break-words text-sm">{row.caption}</p>
      {row.clientComments && <blockquote className="rounded bg-surface-subtle p-3 text-sm">{row.clientComments}</blockquote>}
    </section>
    {access.grants.approve && <section className="portal-card space-y-3"><h2 className="font-semibold">Enviar decisão ou comentário</h2>
      <PortalForm action={decidePortalPublication.bind(null, access.id, id)} submit="">
        <Textarea label="Comentário ou ajustes desejados" name="comment" rows={3} maxLength={2000} />
        <div className="flex flex-wrap gap-2">{row.status === 'pending_approval' && <>
          <Button name="decision" value="approved">Aprovar</Button><Button variant="outline" name="decision" value="changes_requested">Solicitar ajustes</Button>
        </>}<Button variant="outline" name="decision" value="comment">Comentar</Button></div>
      </PortalForm>
    </section>}
    <section className="portal-card space-y-3"><h2 className="font-semibold">Histórico de aprovação</h2>
      {!history.length ? <p className="text-sm text-foreground-muted">Nenhuma decisão registrada.</p> : <ul className="divide-y divide-border">{history.map(event => {
        const details = event.details && typeof event.details === 'object' && !Array.isArray(event.details) ? event.details : {};
        const label = event.action.includes('CHANGES') ? 'Ajustes solicitados' : event.action.endsWith('COMMENT') ? 'Comentário' : 'Aprovação registrada';
        return <li key={event.id} className="space-y-1 py-3 text-sm"><p className="font-medium">{label}</p>
          <p className="text-xs text-foreground-muted">{typeof details.author === 'string' && `${details.author} · `}{event.createdAt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</p>
          {typeof details.comment === 'string' && details.comment && <p className="whitespace-pre-wrap break-words">{details.comment}</p>}</li>;
      })}</ul>}
    </section>
  </>;
}
