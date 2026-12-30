import { DecisionList } from '../../components/ui/publication-history';
import { decisionHistory } from '../../lib/publication-history';
import { publicationSources } from '../../lib/publication-media';
import PortalReview from './portal-review';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import { civilDate } from '../../lib/civil-date';
import { formatDateBR } from '../../lib/date';
import type { PortalAccess } from '../../lib/portal-access';
import { portalPublications, publicationMedia } from '../../lib/portal-data';
import { portalPage, portalParam } from '../../lib/portal-period';
import { portalPath } from '../../lib/portal-policy';
import prisma from '../../lib/prisma';
import { operationalToday, taskDay } from '../../lib/task-template-plan';
import { PortalEmpty, PortalPager, PortalTitle } from './portal-ui';

const labels: Record<string, string> = { pending_approval: 'Aguardando aprovação', approved: 'Aprovada', changes_requested: 'Ajustes solicitados', scheduled: 'Programada', in_production: 'Em produção', posted: 'Publicada', published: 'Publicada' };
import { publicationChannels } from '../../lib/publication-media';
const networks: Record<string, string> = publicationChannels;
type Query = Record<string, string | string[] | undefined>;
import { calendarRows } from '../../lib/portal-groups';

function period(query: Query) {
  const mode = portalParam(query, 'view');
  let start = operationalToday();
  try { start = civilDate(portalParam(query, 'date')); } catch { /* Open the current calendar by default. */ }
  if (mode === 'day') return { mode, start: taskDay(start), end: taskDay(start), days: 1, offset: 0 };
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
  const list = range.mode === 'list' || range.mode === 'day';
  const { records, more, counts } = await calendarRows(access, range.start, range.end, page, list);
  const item = (row: typeof records[number], compact = false) => <li key={row.id} className={compact ? 'rounded bg-surface p-2 text-xs' : 'space-y-1 px-4 py-3 text-sm'}>
    <Link prefetch={false} href={`${base}/${encodeURIComponent(row.id)}`} className="line-clamp-2 wrap-anywhere font-semibold text-primary hover:underline">{row.caption}</Link>
    <p className="text-xs text-foreground-muted">{!compact && `${formatDateBR(row.scheduledDate)} · `}{networks[row.platform] || row.platform} · {labels[row.status]}</p>
  </li>;
  return <><PortalTitle title="Publicações" />
    <form method="get" className="portal-card flex flex-wrap items-end gap-3">
      <label className="grid gap-1 text-sm font-medium">Visualização<select name="view" defaultValue={range.mode} className="min-h-10 rounded border border-input bg-surface px-2"><option value="month">Calendário mensal</option><option value="week">Calendário semanal</option><option value="list">Lista do mês</option><option value="day">Lista do dia</option></select></label>
      <Input label="Data de referência" type="date" name="date" defaultValue={range.start} required /><Button>Consultar</Button>
    </form>
    {!records.length ? <PortalEmpty>{list && page > 1 ? 'Fim da lista. Volte à página anterior.' : 'Nenhuma publicação compartilhada neste período.'}</PortalEmpty> : list ?
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">{records.map(record => item(record))}</ul> :
      <div className="portal-scroll overflow-x-auto pb-2" role="region" aria-label="Calendário de publicações" tabIndex={0}>
        <div className="grid min-w-[42rem] grid-cols-7 gap-1">
          {['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(label => <p key={label} className="py-1 text-xs font-semibold text-foreground-muted">{label}</p>)}
          {Array.from({ length: range.offset }, (_, index) => <div key={`before-${index}`} />)}
          {Array.from({ length: range.days }, (_, index) => {
            const date = civilDate(range.start); date.setUTCDate(date.getUTCDate() + index);
            return <section key={index} className="min-h-20 rounded border border-border bg-surface-subtle p-2"><h2 className="mb-1 text-xs font-medium">{date.getUTCDate()}</h2>
              {counts.has(taskDay(date)) && <Link prefetch={false} className="text-xs font-semibold text-primary hover:underline" href={`${base}?view=day&date=${taskDay(date)}`}>Ver dia ({counts.get(taskDay(date))})</Link>}
              <ul className="space-y-1">{records.filter(row => row.scheduledDate === taskDay(date)).map(row => item(row, true))}</ul></section>;
          })}
        </div>
      </div>}
    {list && <PortalPager base={base} page={page} more={more} query={{ ...query, view: range.mode, date: range.start }} />}
    <PortalEmpty>As métricas orgânicas serão exibidas quando houver uma integração com dados disponíveis.</PortalEmpty>
  </>;
}

export async function PortalPublicationDetail({ access, id, query }: { query: Query; access: PortalAccess; id: string }) {
  const row = await prisma.publication.findFirst({ where: { ...portalPublications(access), id }, select: { id: true, caption: true, scheduledDate: true, status: true,
    revision: true, postType: true, channels: true, platform: true, imageUrl: true, images: true, clientComments: true, creatives: { select: { position: true } } } });
  if (!row) notFound();
  const page = portalPage(query);
  const history = await decisionHistory(prisma, { organizationId: access.organizationId, clientId: access.clientId, publicationId: id }, page - 1);
  const media = publicationMedia(row);
  const sources = publicationSources(row).map((_, index) => {
    const item = media.find(value => value.index === index);
    if (!item) return '';
    return item.stored || item.url.startsWith('data:')
      ? `/api/portal/${encodeURIComponent(access.id)}/media/${encodeURIComponent(id)}/${index}?revision=${row.revision}` : item.url;
  });
  const channels = Array.isArray(row.channels) && row.channels.length ? row.channels.map(String) : [row.platform];
  return <><PortalTitle title="Detalhes da publicação"><Link className="text-sm font-semibold text-primary hover:underline" href={portalPath(access.id, 'social')}>Voltar às publicações</Link></PortalTitle>
    <p className="text-sm text-foreground-muted">Revisão {row.revision} · {formatDateBR(row.scheduledDate)} · {channels.map(value => networks[value] || value).join(', ')} · {labels[row.status]}</p>
    <PortalReview key={id + ':' + row.revision} sources={sources} revision={row.revision} carousel={row.postType === 'carousel'}
      caption={row.caption} pending={row.status === 'pending_approval'} canApprove={access.grants.approve} accessId={access.id} id={id} />
    <section className="portal-card space-y-3"><h2 className="font-semibold">Histórico de aprovação</h2>
      <DecisionList rows={history.rows} />
      <PortalPager base={portalPath(access.id, 'social') + '/' + encodeURIComponent(id)} page={page} more={history.more} query={{}} />
    </section>
  </>;
}
