'use client';

import { choiceLabel } from '../../lib/choice-label';
import { useWriteIntent } from '../../hooks/useWriteIntent';
import PublicationHistory from '../../components/ui/publication-history';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Archive, CalendarDays, ChevronLeft, ChevronRight, Copy, ExternalLink, Image as ImageIcon, LayoutGrid, Link2,
  List, Maximize2, MoreHorizontal, Pencil, Plus, RefreshCw, Search, UserRound } from 'lucide-react';
import SavedViews from '../../components/ui/saved-views';
import { approvalStatuses, emptyFilters, type SavedView, type ViewFilters } from '../../lib/workspace-views';
import { notify } from '../../lib/notifications';
import { useWritePermission } from '../../hooks/useWritePermission';
import { PageHeader } from '../../components/ui/page-header';
import Button from '../../components/ui/button';
import Modal from '../../components/ui/modal';
import StatusBadge from '../../components/ui/status-badge';
import EmptyState from '../../components/ui/empty-state';
import PublicationCreative from '../../components/ui/publication-creative';
import type { Client, Publication } from '../../types';
import { formatDateBR } from '../../lib/date';
import { browserPublicationUrl, isPublicationVideo, type PreparedPublicationCreative, type PublicationCreativeInput } from '../../lib/publication-media';
import PublicationEditor from './PublicationEditor';
import { useServerPage } from '../../components/ui/server-page';
import { publicationPage } from './actions';
import { ChannelIcon, channelName, ClientMark, PlannerLink, publicationStatusTabs } from './publication-ui';
import './publications.css';

export interface PublicationFormPayload {
  clientId: string;
  clientName: string;
  companyName: string;
  imageUrl: string;
  images: string[];
  postType: string;
  caption: string;
  scheduledDate: string;
  responsibleUser: string;
  platform: string;
  channels: string[];
  imageSource?: string;
  imageFileName?: string;
  imageSize?: number;
  imageMimeType?: string;
  creativeInputs?: PublicationCreativeInput[];
  expectedVersion?: string;
}

export interface PublicationActionResult {
  success: boolean;
  data?: Publication;
  error?: string;
}

interface PublicacoesViewProps {
  plannerEnabled?: boolean;
  plannerIntent?: { publicationId?: string; date?: string; create?: boolean; filters?: ViewFilters };
  savedViews?: SavedView[];
  defaultView?: string;
  serverPage?: Awaited<ReturnType<typeof publicationPage>>;
  org?: string;
  initialPublications: Publication[];
  clients: Client[];
  members: { id?: string; name: string }[];
  prepare?: (data: FormData) => Promise<{ media?: PreparedPublicationCreative; error?: string }>;
  onCreate: (payload: PublicationFormPayload, intent: string) => Promise<PublicationActionResult>;
  onUpdate: (id: string, payload: PublicationFormPayload) => Promise<PublicationActionResult>;
  onArchive: (id: string) => Promise<PublicationActionResult>;
  onArchiveMany: (ids: string[]) => Promise<{ success: boolean; archivedIds?: string[]; error?: string }>;
  onRestore: (id: string) => Promise<PublicationActionResult>;
  onRestoreMany: (ids: string[]) => Promise<{ success: boolean; data?: Publication[]; error?: string }>;
  onRegenerateLink: (id: string, revision: number, version: string) => Promise<PublicationActionResult>;
}

const batchSize = 24;
const layoutKey = 'nvhub.publications.layout';
const layoutEvent = 'nvhub:publication-layout';
function subscribeLayout(listener: () => void) {
  window.addEventListener('storage', listener);
  window.addEventListener(layoutEvent, listener);
  return () => { window.removeEventListener('storage', listener); window.removeEventListener(layoutEvent, listener); };
}
const readLayout = () => {
  try { return window.localStorage.getItem(layoutKey) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
};
const initialLayout = () => 'grid';
function setLayout(value: string) {
  try { window.localStorage.setItem(layoutKey, value); } catch { return; }
  window.dispatchEvent(new Event(layoutEvent));
}

const isArchived = (item: Publication) => item.status === 'archived' || !!item.archivedAt;
function matchesStatus(item: Publication, filter: string) {
  if (filter === 'archived') return isArchived(item);
  if (isArchived(item)) return false;
  return filter === 'all' || (filter === 'awaiting_approval' ? approvalStatuses.includes(item.status) : item.status === filter);
}
function publicationMedia(item: Publication, index = 0) {
  const source = item.creatives?.[index];
  return { src: source?.url || (item.images?.length ? item.images[index] : item.imageUrl), fallback: browserPublicationUrl(source?.originalUrl) };
}

function PublicationCard({ item, client, layout, canWrite, priority, now, pending, selecting, selected, selectionDisabled, onSelect, onOpen, onEdit, onArchive, onRestore, onLink }: {
  item: Publication; client?: Client; layout: string; canWrite: boolean; priority: boolean; now: number; pending: boolean;
  selecting: boolean; selected: boolean; selectionDisabled: boolean; onSelect: () => void;
  onOpen: () => void; onEdit: (index?: number) => void; onArchive: () => void; onRestore: () => void; onLink: () => void;
}) {
  const archived = isArchived(item);
  const linkExpired = item.approvalLinkStatus !== 'not_created' && !!item.approvalLinkExpiresAt && Date.parse(item.approvalLinkExpiresAt) <= now;
  const linkAvailable = !linkExpired && !archived
    && (!!item.approvalLink || item.approvalLinkStatus === 'active');
  const linkActive = !!item.approvalLink && linkAvailable;
  const showApproval = !archived;
  const channels = item.channels?.length ? item.channels : item.platform ? [item.platform] : [];
  const mediaCount = item.creatives?.length || item.images?.length || Number(!!item.imageUrl);
  const media = publicationMedia(item);
  const [unavailable, setUnavailable] = useState(!media.src);
  const [copied, setCopied] = useState(false);
  const title = item.companyName || item.clientName || 'Cliente sem nome';
  const type = item.postType === 'carousel' || mediaCount > 1 ? 'Carrossel' : isPublicationVideo(media.src || '') ? 'Vídeo' : 'Imagem';
  const canGenerate = showApproval && canWrite && !linkActive;
  const canRecover = !!(item.creatives?.[0]?.originalUrl || media.fallback);
  const linkLabel = linkExpired ? 'Renovar link' : 'Gerar link';
  const linkDetail = linkAvailable && item.approvalLinkExpiresAt
    ? `Expira em ${new Date(item.approvalLinkExpiresAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : '';
  let linkState = 'Sem link';
  if (linkAvailable) linkState = 'Link ativo';
  else if (linkExpired) linkState = 'Link expirado';
  else if (item.status === 'changes_requested') linkState = 'Aguardando ajustes';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(new URL(item.approvalLink, location.origin).href);
      setCopied(true);
      notify.success('Link copiado.');
    } catch { notify.error('Não foi possível copiar o link. Use Abrir link.'); }
  };

  return <article className={`pub-card relative min-w-0 rounded-lg border border-border bg-surface ${selected ? 'pub-card-selected' : ''} ${layout === 'list' ? 'pub-card-list' : ''}`}>
    {selecting && <label className="absolute left-2 top-2 z-10 grid size-10 place-items-center rounded-md border border-border bg-surface">
      <input type="checkbox" checked={selected} disabled={selectionDisabled} onChange={onSelect}
        className="size-5 accent-primary" />
      <span className="sr-only">Selecionar publicação de {title}: {item.caption || 'Sem legenda'}</span>
    </label>}
    <div className="pub-cover relative isolate overflow-hidden bg-surface-subtle">
      <button type="button" aria-label={`Ampliar criativo de ${title}`} onClick={onOpen}
        className="pub-cover-button block h-full w-full overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
        <PublicationCreative {...media} priority={priority} alt={`Criativo de ${title}`} onUnavailable={() => setUnavailable(true)} />
        {media.src && !unavailable && <span className="pub-zoom absolute bottom-2 right-2 grid size-8 place-items-center rounded-md border border-border bg-surface text-foreground-secondary"><Maximize2 className="size-4" aria-hidden="true" /></span>}
      </button>
      {mediaCount > 1 && <span className="absolute bottom-2 left-2 rounded border border-border bg-surface px-2 py-1 text-xs font-medium tabular-nums">{mediaCount} mídias</span>}
      {unavailable && canWrite && !archived && <button type="button" onClick={() => onEdit(canRecover ? 0 : undefined)}
        className="absolute bottom-2 right-2 rounded-md bg-surface px-2 py-1.5 text-xs font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary">
        {canRecover ? 'Recuperar mídia' : 'Substituir mídia'}
      </button>}
    </div>
    <div className="pub-card-body min-w-0 space-y-3 p-4">
      <div className="flex items-center gap-2.5">
        <ClientMark client={client} name={title} />
        <div className="min-w-0 flex-1"><h2 className="truncate text-sm font-semibold text-foreground" title={title}>{title}</h2>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge type="publication" status={item.status} /><p className="text-xs text-foreground-muted">{type}</p>
          </div>
        </div>
      </div>
      <button type="button" onClick={onOpen} className="block w-full rounded-sm text-left focus-visible:outline-2 focus-visible:outline-primary" aria-label={`Ler publicação de ${title}`}>
        <span className="pub-caption block min-h-9 whitespace-pre-line wrap-anywhere text-sm text-foreground-secondary">{item.caption || 'Sem legenda'}</span>
      </button>
      <PublicationHistory item={item} />
        {item.clientComments && <p className="line-clamp-2 border-l-2 border-warning pl-2 text-xs text-foreground-secondary" title={item.clientComments}>{item.clientComments}</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-foreground-muted">
        <time dateTime={item.scheduledDate} className="flex items-center gap-1.5 tabular-nums"><CalendarDays aria-hidden="true" className="size-3.5 shrink-0" />{formatDateBR(item.scheduledDate) || 'Sem data'}</time>
        <span className="inline-flex min-w-0 items-center gap-1.5"><UserRound aria-hidden="true" className="size-3.5 shrink-0" /><span className="truncate">{item.responsibleUser || 'Sem responsável'}</span></span>
        {channels.length > 0 && <ul className="ml-auto flex items-center gap-1.5" aria-label="Redes sociais">
          {channels.map(channel => <li key={channel} title={channelName(channel)}><span className="sr-only">{channelName(channel)}</span><ChannelIcon channel={channel} /></li>)}
        </ul>}
      </div>
    </div>
    <div className="pub-card-actions flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border px-3 py-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
        {showApproval && <span title={linkDetail || undefined} className="px-1 text-xs text-foreground-muted">
          {linkState}{linkDetail && <span className="sr-only">. {linkDetail}</span>}
        </span>}
        {linkActive && showApproval && <button type="button" className="pub-icon" aria-label={copied ? 'Link copiado' : 'Copiar link'} onClick={() => void copy()}><Copy className="size-4" aria-hidden="true" /></button>}
        {canGenerate && <Button type="button" variant="ghost" size="sm" className="gap-1.5 text-primary" isLoading={pending} onClick={onLink}><Link2 className="size-3.5" aria-hidden="true" />{linkLabel}</Button>}
        {archived && canWrite && <Button type="button" variant="ghost" size="sm" className="gap-1.5" isLoading={pending} onClick={onRestore}><RefreshCw className="size-3.5" aria-hidden="true" />Restaurar</Button>}
      </div>
      {!archived && canWrite && <Button type="button" variant="ghost" size="sm" className="gap-1.5" disabled={pending} onClick={() => onEdit()}><Pencil className="size-3.5" aria-hidden="true" />Editar</Button>}
      {!archived && (canWrite || linkActive) && <details className="pub-menu relative">
        <summary aria-label={`Ações de ${title}`} className="pub-icon cursor-pointer list-none"><MoreHorizontal className="size-5" aria-hidden="true" /></summary>
        <div className="absolute right-0 z-10 mt-1 grid min-w-36 gap-1 rounded-md border border-border bg-surface-elevated p-1 shadow-elevated"
          onKeyDown={event => { if (event.key === 'Escape') { const menu = event.currentTarget.closest('details'); if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); } } }}>
          {linkActive && <a href={item.approvalLink} target="_blank" rel="noopener noreferrer" className="pub-menu-item"><ExternalLink className="size-4" aria-hidden="true" />Abrir link</a>}
          {canWrite && linkActive && <button type="button" className="pub-menu-item" disabled={pending} onClick={event => {
            const menu = event.currentTarget.closest('details'); if (menu) menu.open = false;
            if (window.confirm('Renovar o link? O endereço anterior deixará de funcionar. A revisão e a decisão do cliente serão mantidas.')) onLink();
          }}><RefreshCw className="size-4" aria-hidden="true" />Renovar link</button>}
          {canWrite && canRecover && !unavailable && <button type="button" className="pub-menu-item" disabled={pending} onClick={event => {
            const menu = event.currentTarget.closest('details'); if (menu) menu.open = false;
            onEdit(0);
          }}><RefreshCw className="size-4" aria-hidden="true" />Atualizar miniatura</button>}
          {canWrite && <button type="button" className="pub-menu-item text-danger" disabled={pending} onClick={event => {
            const menu = event.currentTarget.closest('details'); if (menu) menu.open = false;
            onArchive();
          }}><Archive className="size-4" aria-hidden="true" />Arquivar</button>}
        </div>
      </details>}
    </div>
  </article>;
}

export default function PublicacoesView({ org = '', serverPage, savedViews, defaultView, initialPublications, clients, members, prepare,
  onCreate, onUpdate, onArchive, onArchiveMany, onRestore, onRestoreMany, onRegenerateLink, plannerIntent, plannerEnabled }: PublicacoesViewProps) {
  const [publications, setPublications] = useState(initialPublications);
  const [previousInitial, setPreviousInitial] = useState(initialPublications);
  if (previousInitial !== initialPublications) {
    setPreviousInitial(initialPublications);
    setPublications(initialPublications);
  }
  const initial = plannerIntent?.filters || emptyFilters;
  const [filters, setFilters] = useState(initial);
  const [focused, setFocused] = useState(plannerIntent?.publicationId || '');
  const [limit, setLimit] = useState(batchSize);
  const intent = useWriteIntent();
  const [editor, setEditor] = useState<{ item?: Publication; recoverIndex?: number } | null>(plannerIntent?.create ? {} : null);
  const [archive, setArchive] = useState<Publication | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Pick<Publication, 'id' | 'companyName' | 'clientName' | 'caption'>[]>([]);
  const selectedIds = selected.map(row => row.id);
  const selectionRow = ({ id, companyName, clientName, caption }: Publication) => ({ id, companyName, clientName, caption: caption.slice(0, 100) });
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [viewer, setViewer] = useState<{ item: Publication; index: number } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const canWrite = useWritePermission('publications');
  const layout = useSyncExternalStore(subscribeLayout, readLayout, initialLayout);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const remote = useServerPage(serverPage, { org, filters, focused }, publicationPage);
  const legacy = remote.data?.legacy ?? serverPage?.legacy ?? [];
  const matching = remote.data?.rows ?? publications.filter(item => (!focused || focused === item.id)
    && (filters.person === 'all' || item.responsibleUser === filters.person)
    && [item.companyName, item.clientName, item.caption].some(value => value.toLocaleLowerCase('pt-BR').includes(filters.search.trim().toLocaleLowerCase('pt-BR'))));
  const filtered = remote.data?.rows ?? matching.filter(item => focused || matchesStatus(item, filters.status));
  const restoring = filters.status === 'archived' && !focused;
  const selectable = filtered.filter(item => isArchived(item) === restoring);
  const clearSelection = () => { setSelected([]); setSelecting(false); };
  const applyFilters = (next: ViewFilters) => { setFilters(next); setLimit(batchSize); setFocused(''); clearSelection(); };
  const update = (result: Publication) => setPublications(items => items.map(item => item.id === result.id ? result : item));
  const closeEditor = () => {
    intent.reset();
    setEditor(null);
    const url = new URL(window.location.href);
    if (url.searchParams.get('nova') === '1') {
      url.searchParams.delete('nova');
      url.searchParams.delete('data');
      window.history.replaceState(null, '', url);
    }
  };

  const run = async (item: Publication, operation: 'archive' | 'restore' | 'link') => {
    if (pending) return;
    setPending(item.id);
    const finish = notify.saving();
    try {
      const result = operation === 'link' ? await onRegenerateLink(item.id, item.revision ?? 0, item.updatedAt ?? '')
        : await (operation === 'archive' ? onArchive : onRestore)(item.id);
      if (!result.success) { notify.error(result.error || 'Não foi possível concluir a ação.'); return; }
      if (serverPage) remote.reload();
      if (result.data) update(result.data);
      else if (operation === 'archive') update({ ...item, status: 'archived', archivedAt: new Date().toISOString() });
      else if (operation === 'restore') update({ ...item, status: 'pending_approval', archivedAt: undefined, archivedBy: undefined, approvalLink: '', approvalLinkExpiresAt: undefined });
      if (operation === 'archive') setArchive(null);
      notify.success(operation === 'archive' ? 'Publicação arquivada.' : operation === 'restore' ? 'Publicação restaurada.' : 'Link de aprovação gerado.');
    } catch { notify.error('Não foi possível concluir a ação. Tente novamente.'); }
    finally { finish(); setPending(null); }
  };

  const save = async (payload: PublicationFormPayload) => {
    const result = editor?.item ? await onUpdate(editor.item.id, payload) : await onCreate(payload, intent.key());
    if (result.success && result.data) {
      if (serverPage) { if (editor?.item) remote.reload(); else remote.go(1); }
      if (editor?.item) update(result.data);
      else { setPublications(items => [result.data!, ...items.filter(item => item.id !== result.data!.id)]); applyFilters(emptyFilters); }
      closeEditor();
      notify.success(editor?.item ? 'Publicação atualizada.' : 'Publicação cadastrada.');
    }
    return result;
  };

  const runBulk = async () => {
    if (pending || !selected.length) return;
    setPending('bulk');
    const ids = selected.map(item => item.id);
    const finish = notify.saving();
    try {
      if (restoring) {
        const result = await onRestoreMany(ids);
        if (!result.success || !result.data) { notify.error(result.error || 'Não foi possível restaurar as publicações.'); return; }
        const restored = new Map(result.data.map(item => [item.id, item]));
        setPublications(items => items.map(item => restored.get(item.id) || item));
        if (serverPage) remote.reload();
        setConfirmBulk(false);
        clearSelection();
        notify.success(`${result.data.length} ${result.data.length === 1 ? 'publicação restaurada' : 'publicações restauradas'}.`);
        return;
      }
      const result = await onArchiveMany(ids);
      if (!result.success) { notify.error(result.error || 'Não foi possível arquivar as publicações.'); return; }
      const archivedIds = result.archivedIds || ids;
      setPublications(items => items.map(item => archivedIds.includes(item.id)
        ? { ...item, status: 'archived', archivedAt: item.archivedAt || new Date().toISOString() } : item));
      if (serverPage) remote.reload();
      setConfirmBulk(false);
      clearSelection();
      notify.success(`${archivedIds.length} ${archivedIds.length === 1 ? 'publicação arquivada' : 'publicações arquivadas'}.`);
    } catch { notify.error(restoring ? 'Não foi possível restaurar as publicações. Tente novamente.' : 'Não foi possível arquivar as publicações. Tente novamente.'); }
    finally { finish(); setPending(null); }
  };

  const viewerTotal = viewer ? viewer.item.creatives?.length || viewer.item.images?.length || Number(!!viewer.item.imageUrl) : 0;
  return <div className="pub-page min-w-0 space-y-4">
    <PageHeader variant="operational" title="Controle de Publicações" description="Acompanhe criativos, aprovações e datas de postagem."
      actions={<>{plannerEnabled && <PlannerLink href="/tarefas" />}
        {canWrite && <Button type="button" className="gap-2" onClick={() => setEditor({})}><Plus className="size-4" aria-hidden="true" />Nova publicação</Button>}</>} />
    {focused && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2">
      <p className="text-sm text-foreground-secondary">Publicação selecionada no planner</p>
      <Button type="button" variant="ghost" size="sm" onClick={() => { setFocused(''); clearSelection(); }}>Ver todas</Button>
    </div>}
    <section className="min-w-0 rounded-lg border border-border bg-surface" aria-label="Filtros de publicações">
      <div className="pub-toolbar flex min-w-0 flex-wrap items-center gap-2 px-3 py-3">
        <label className="relative min-w-42 flex-1">
          <Search className="pointer-events-none absolute left-3 top-3 size-4 text-foreground-muted" aria-hidden="true" />
          <span className="sr-only">Buscar publicações</span>
          <input type="search" value={filters.search} onChange={event => applyFilters({ ...filters, search: event.target.value })}
            placeholder="Buscar por cliente ou legenda" className="pub-input h-10 w-full min-w-0 rounded-md border pl-9 pr-3 text-sm" />
        </label>
        <select aria-label="Filtrar por responsável" className="pub-input min-h-10 min-w-0 max-w-full rounded-md border px-2.5 text-sm"
          value={filters.person} onChange={event => applyFilters({ ...filters, person: event.target.value })}>
          <option value="all">Todos os responsáveis</option>
          {org && filters.person !== 'all' && !members.some(m => 'id:' + m.id === filters.person)
            && !legacy.some(item => item.value === filters.person) &&
            <option value={filters.person}>{/^(id|legacy):/.test(filters.person) ? 'Responsável indisponível' : filters.person + ' (por nome)'}</option>}
          {org ? members.map(m => <option key={m.id} value={'id:' + m.id}>{choiceLabel(m.name, m.id)}</option>) : Array.from(new Set([...members.map(item => item.name), ...(filters.person === 'all' ? [] : [filters.person])])).map(name => <option key={name}>{name}</option>)}
          {org && legacy.length > 0 && <optgroup label="Responsáveis sem vínculo">
            {legacy.map(item => <option key={item.value} value={item.value}>{item.label} · legado</option>)}
          </optgroup>}
        </select>
        {savedViews && <SavedViews module="publications" initial={savedViews} initialDefault={defaultView} filters={filters} onApply={applyFilters} />}
        <div className="pub-segment ml-auto inline-flex rounded-md bg-surface-subtle p-1" role="group" aria-label="Visualização das publicações">
          <button type="button" aria-label="Grade" title="Grade" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}><LayoutGrid className="size-4" aria-hidden="true" /></button>
          <button type="button" aria-label="Lista compacta" title="Lista compacta" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List className="size-4" aria-hidden="true" /></button>
        </div>
      </div>
      <div className="pub-tabs flex min-w-0 gap-1 overflow-x-auto border-t border-border px-2" role="group" aria-label="Status de aprovação">
        {publicationStatusTabs.map(([key, label]) => <button key={key} type="button" aria-pressed={filters.status === key && !focused}
          onClick={() => applyFilters({ ...filters, status: key })} className="shrink-0 whitespace-nowrap px-2.5 py-3 text-xs font-medium">
          {label}<span className="ml-1.5 tabular-nums text-foreground-muted">{remote.data ? remote.data.counts[key] ?? 0 : matching.filter(item => matchesStatus(item, key)).length}</span>
        </button>)}
      </div>
    </section>
    {canWrite && !remote.error && !remote.pending && selectable.length > 0 && <div className="flex flex-wrap items-center gap-2" aria-label="Ações em massa">
      {!selecting ? <Button type="button" variant="outline" size="sm" disabled={!!pending} onClick={() => setSelecting(true)}>Selecionar publicações</Button> : <>
        <span role="status" className="mr-auto text-sm tabular-nums text-foreground-secondary">{selected.length} {selected.length === 1 ? 'selecionada' : 'selecionadas'}</span>
        <Button type="button" variant="ghost" size="sm" disabled={!!pending} onClick={() => setSelected([...selected, ...selectable.filter(item => !selectedIds.includes(item.id)).map(selectionRow)].slice(0, 200))}>
          {serverPage ? 'Selecionar esta página' : selectable.length > 200 ? 'Selecionar primeiras 200' : `Selecionar resultados (${selectable.length})`}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={!!pending} onClick={clearSelection}>Cancelar seleção</Button>
        <Button type="button" variant={restoring ? 'primary' : 'danger'} size="sm" disabled={!selected.length || !!pending} onClick={() => setConfirmBulk(true)}>{restoring ? 'Restaurar selecionadas' : 'Arquivar selecionadas'}</Button>
      </>}
    </div>}
    {remote.controls}
    {remote.error || remote.pending ? null : filtered.length ? <>
      <div className={layout === 'grid' ? 'pub-grid grid gap-4' : 'grid gap-2'}>
        {filtered.slice(0, limit).map((item, index) => <PublicationCard key={`${item.id}:${item.updatedAt || ''}:${item.imageUrl}`} item={item}
          client={clients.find(client => client.id === item.clientId)} layout={layout} canWrite={canWrite} priority={index < 2} now={now} pending={pending === item.id}
          selecting={selecting && canWrite && isArchived(item) === restoring} selected={selectedIds.includes(item.id)} selectionDisabled={!!pending || (!selectedIds.includes(item.id) && selected.length >= 200)}
          onSelect={() => setSelected(rows => selectedIds.includes(item.id) ? rows.filter(row => row.id !== item.id) : [...rows, selectionRow(item)])}
          onOpen={() => setViewer({ item, index: 0 })} onEdit={recoverIndex => setEditor({ item, recoverIndex })}
          onArchive={() => setArchive(item)} onRestore={() => void run(item, 'restore')} onLink={() => void run(item, 'link')} />)}
      </div>
      {filtered.length > limit && <div className="flex flex-wrap items-center justify-center gap-3 py-3">
        <p className="text-xs text-foreground-muted">{limit} de {filtered.length} publicações</p>
        <Button type="button" variant="outline" onClick={() => setLimit(limit + batchSize)}>Carregar mais</Button>
      </div>}
    </> : <div className="rounded-lg border border-border bg-surface px-4 py-12">
      <EmptyState icon={<ImageIcon className="size-5" aria-hidden="true" />} title="Nenhuma publicação encontrada"
        description={focused || serverPage ? 'Confira as outras publicações do espaço de trabalho.' : publications.length ? 'Altere os filtros para ampliar a busca.' : 'Cadastre um criativo para acompanhar a aprovação.'} />
      {(serverPage || publications.length > 0 || focused) && <div className="mt-3 text-center"><Button type="button" variant="outline" size="sm" onClick={() => applyFilters(emptyFilters)}>Limpar filtros</Button></div>}
    </div>}
    {editor && canWrite && <PublicationEditor publication={editor.item} recoverIndex={editor.recoverIndex} date={plannerIntent?.date}
      clients={clients} members={members} prepare={prepare} onClose={closeEditor} onSave={save} />}
    {archive && <Modal isOpen title="Arquivar publicação" onClose={() => { if (!pending) setArchive(null); }}
      footer={<><Button type="button" variant="ghost" disabled={!!pending} onClick={() => setArchive(null)}>Cancelar</Button>
        <Button type="button" variant="danger" isLoading={pending === archive.id} onClick={() => void run(archive, 'archive')}>Arquivar</Button></>}>
      <p className="text-sm text-foreground-secondary">A publicação de {archive.companyName || archive.clientName} vai para a aba Arquivadas e o link de aprovação fica indisponível.</p>
    </Modal>}
    {confirmBulk && <Modal isOpen title={restoring ? 'Restaurar publicações' : 'Arquivar publicações'} onClose={() => { if (!pending) setConfirmBulk(false); }}
      footer={<><Button type="button" variant="ghost" disabled={!!pending} onClick={() => setConfirmBulk(false)}>Cancelar</Button>
        <Button type="button" variant={restoring ? 'primary' : 'danger'} isLoading={pending === 'bulk'} disabled={!selected.length} onClick={() => void runBulk()}>{restoring ? 'Restaurar' : 'Arquivar'} {selected.length} {selected.length === 1 ? 'publicação' : 'publicações'}</Button></>}>
      <p className="text-sm text-foreground-secondary">{restoring
        ? 'As decisões registradas para a revisão atual serão mantidas. As demais publicações voltarão para Aguardando aprovação. Os links antigos continuarão inválidos.'
        : `${selected.length} ${selected.length === 1 ? 'publicação vai' : 'publicações vão'} para a aba Arquivadas. Os links de aprovação ficarão indisponíveis. Você pode restaurar as publicações depois.`}</p>
      <ul className="mt-4 max-h-56 space-y-2 overflow-y-auto text-sm text-foreground-secondary" aria-label="Publicações selecionadas">
        {selected.map(item => <li key={item.id}><span className="font-medium">{item.companyName || item.clientName}</span><span className="ml-2">{item.caption.slice(0, 100) || 'Sem legenda'}</span></li>)}
      </ul>
    </Modal>}
    {viewer && <Modal isOpen title={viewer.item.companyName || 'Publicação'} size="xl" onClose={() => setViewer(null)}
      footer={viewerTotal > 1 ? <div className="flex items-center gap-2" aria-label="Navegação do carrossel">
        <button type="button" className="pub-icon" aria-label="Mídia anterior" disabled={!viewer.index} onClick={() => setViewer({ ...viewer, index: viewer.index - 1 })}><ChevronLeft className="size-5" /></button>
        <span role="status" className="text-sm tabular-nums text-foreground-muted">{viewer.index + 1} / {viewerTotal}</span>
        <button type="button" className="pub-icon" aria-label="Próxima mídia" disabled={viewer.index + 1 >= viewerTotal} onClick={() => setViewer({ ...viewer, index: viewer.index + 1 })}><ChevronRight className="size-5" /></button>
      </div> : undefined}>
      <div className="pub-viewer rounded-md bg-surface-subtle"><PublicationCreative {...publicationMedia(viewer.item, viewer.index)} play priority alt={`Criativo ${viewer.index + 1} da publicação`} /></div>
      <p className="mt-4 whitespace-pre-wrap wrap-anywhere text-sm text-foreground-secondary">{viewer.item.caption}</p>
      <PublicationHistory item={viewer.item} />
              {viewer.item.clientComments && <blockquote className="mt-3 border-l-2 border-warning pl-3 text-sm text-foreground-secondary">{viewer.item.clientComments}</blockquote>}
    </Modal>}
  </div>;
}
