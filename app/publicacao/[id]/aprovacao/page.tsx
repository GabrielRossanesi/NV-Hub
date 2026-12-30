'use client';

import { useUnsaved } from '../../../../hooks/useUnsaved';

import { Suspense, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { CalendarDays, Check, CheckCircle2, Clock3, MessageSquareText, Share2 } from 'lucide-react';
import { LogoHorizontal } from '../../../../components/ui/logo';
import Button from '../../../../components/ui/button';
import { useMounted } from '../../../../hooks/useMounted';
import { isDatabaseDataMode } from '../../../../lib/data-mode';
import { formatDateBR } from '../../../../lib/date';
import { channelLabels, publicationSources } from '../../../../lib/publication-media';
import { useStore } from '../../../../lib/store';
import type { PublicApprovalPublication } from '../../../../types';
import { approvePublicationByTokenAction, readPublicApproval, requestPublicationChangesByTokenAction } from '../../../publicacoes/actions';
import { useApprovalMedia } from '../../../../components/ui/approval-media';
import Gallery from './gallery';
import styles from './review.module.css';

type Decision = 'approved' | 'changes_requested';
type Review = Awaited<ReturnType<typeof readPublicApproval>>;
const statuses = {
  pending_approval: { label: 'Aguardando aprovação', icon: Clock3, tone: styles.pending },
  approved: { label: 'Aprovado', icon: CheckCircle2, tone: 'bg-success-subtle text-success' },
  changes_requested: { label: 'Ajustes solicitados', icon: MessageSquareText, tone: 'bg-info-subtle text-info' },
  expired: { label: 'Expirado', icon: Clock3, tone: 'bg-danger-subtle text-danger' },
};

function Frame({ status, children }: { status?: keyof typeof statuses; children: ReactNode }) {
  const badge = status && statuses[status];
  return (
    <div className={styles.page}>
      <header className="border-b border-border bg-surface">
        <div className={styles.header}>
          <LogoHorizontal size="sm" />
          {badge && <span className={`flex items-center gap-2 rounded-full px-3 py-2 text-xs font-medium sm:text-body-small ${badge.tone}`}>
            <badge.icon size={16} aria-hidden />{badge.label}
          </span>}
        </div>
      </header>
      {!isDatabaseDataMode && <p className="py-1 text-center text-xs text-foreground-muted">Ambiente demonstrativo</p>}
      {children}
    </div>
  );
}

function Loading() {
  return <Frame>
    <main className={styles.layout} aria-busy="true">
      <span className="sr-only" role="status">Carregando publicação…</span>
      <div className="aspect-square w-full rounded-lg bg-surface-subtle" />
      <div className="h-80 rounded-lg bg-surface" />
    </main>
  </Frame>;
}

function Notice({ status, title, children }: {
  status?: Decision | 'expired'; title: string; children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <Frame status={status}>
    <main className="mx-auto my-auto w-full max-w-md px-4 py-12">
      <div className="space-y-3 rounded-lg border border-border bg-surface p-6 shadow-subtle sm:p-8">
        <h1 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none">{title}</h1>
        <div className="space-y-4 text-sm leading-relaxed text-foreground-secondary">{children}</div>
      </div>
    </main>
  </Frame>;
}

function Details({ publication }: { publication: PublicApprovalPublication }) {
  const { companyName, scheduledDate, channels, platform, approvalLinkExpiresAt } = publication;
  const networks = channelLabels(channels, platform);
  const date = formatDateBR(scheduledDate);
  return <section className={styles.details}>
    <div className="space-y-1">
      <h1 className="text-xl font-semibold tracking-tight text-balance">{companyName || 'Revisão da publicação'}</h1>
      <p className="text-sm text-foreground-secondary">{publication.agencyName && <>{publication.agencyName} · </>}Revisão {publication.revision}</p>
    </div>
    <dl className="grid gap-5">
      <div>
        <dt><CalendarDays aria-hidden size={18} />Previsão de postagem</dt>
        <dd>{date ? <time dateTime={scheduledDate}>{date}</time> : 'A definir'}</dd>
      </div>
      {networks.length > 0 && <div>
        <dt><Share2 aria-hidden size={18} />{networks.length === 1 ? 'Rede social' : 'Redes sociais'}</dt>
        <dd>{new Intl.ListFormat('pt-BR').format(networks)}</dd>
      </div>}
      {approvalLinkExpiresAt && <div>
        <dt><Clock3 aria-hidden size={18} />Prazo de aprovação</dt>
        <dd><time dateTime={approvalLinkExpiresAt}>{new Date(approvalLinkExpiresAt).toLocaleString('pt-BR', {
          dateStyle: 'short', timeStyle: 'short',
        })}</time></dd>
      </div>}
    </dl>
  </section>;
}

class DecisionError extends Error {}

function Actions({ decide, ready }: { ready: boolean; decide: (status: Decision, feedback: string) => Promise<boolean> }) {
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const sending = useRef(false);
  const requestButton = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  useUnsaved(!!comment.trim());
  function toggleForm(open: boolean) {
    if (!open && comment.trim() && !window.confirm('Descartar os ajustes ainda não enviados?')) return;
    if (!open) setComment('');
    setFailed('');
    setEditing(open);
    requestAnimationFrame(() => (open ? field : requestButton).current?.focus());
  }

  async function submit() {
    if ((!editing && !ready) || sending.current || (editing && !comment.trim())) return;
    sending.current = true;
    setBusy(true);
    setFailed('');
    try {
      if (await decide(editing ? 'changes_requested' : 'approved', comment.trim())) return;
      setFailed('Não foi possível confirmar o envio. Tente novamente.');
    } catch (error) {
      setFailed(error instanceof DecisionError ? error.message : 'Não foi possível confirmar o envio. Tente novamente.');
    }
    sending.current = false;
    setBusy(false);
    if (editing) requestAnimationFrame(() => field.current?.focus());
  }

  return <div className={styles.actions}>
    {failed && <p role="alert" className="mb-3 text-sm text-danger">{failed}</p>}
    {editing ? (
      <form onSubmit={event => { event.preventDefault(); void submit(); }}
        onKeyDown={event => { if (!busy && event.key === 'Escape') toggleForm(false); }}>
        <label htmlFor="feedback" className="block text-sm font-medium">Quais ajustes você gostaria de solicitar?</label>
        <textarea ref={field} id="feedback" rows={4} required maxLength={2000} value={comment}
          readOnly={busy} aria-describedby="limit" onChange={event => setComment(event.target.value)} />
        <p id="limit" className="mb-3 text-right text-xs text-foreground-muted tabular-nums">{comment.length} / 2000</p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => toggleForm(false)}>Cancelar</Button>
          <Button type="submit" className="flex-1" isLoading={busy} disabled={!comment.trim()}>
            {busy ? 'Enviando…' : failed ? 'Tentar novamente' : 'Enviar solicitação'}
          </Button>
        </div>
      </form>
    ) : (
      <div className={styles.choices}>
        <Button type="button" onClick={submit} disabled={!ready} isLoading={busy}>
          {!busy && <Check size={18} aria-hidden />}{busy ? 'Aprovando…' : failed ? 'Tentar aprovar novamente' : 'Aprovar publicação'}
        </Button>
        <Button ref={requestButton} variant="outline" type="button" disabled={busy} onClick={() => toggleForm(true)}>
          <MessageSquareText size={17} aria-hidden />Solicitar ajustes
        </Button>
      </div>
    )}
  </div>;
}

const narrow = '(max-width: 55.99rem)';
function subscribeToLayout(change: () => void) {
  const query = window.matchMedia(narrow);
  query.addEventListener('change', change);
  return () => query.removeEventListener('change', change);
}

function Pending({ publication, decide }: {
  publication: PublicApprovalPublication; decide: (status: Decision, feedback: string) => Promise<boolean>;
}) {
  const mobile = useSyncExternalStore(subscribeToLayout, () => window.matchMedia(narrow).matches, () => false);
  const sources = publicationSources({ imageUrl: publication.imageUrl ?? null, images: publication.images });
  const media = useApprovalMedia(sources, publication.postType === 'carousel');
  const details = <Details publication={publication} />;
  return <Frame status="pending_approval">
    <main className={styles.layout}>
      <div className={styles.reading}>
        {mobile && details}
        <article className={styles.post} aria-label="Prévia da publicação">
          <Gallery key={media.attempt} sources={sources} report={media.report}
            format={publication.postType} />
          {publication.caption && <section className={styles.caption}>
            <h2 className="mb-2 text-sm font-semibold">Legenda</h2>
            <p className="whitespace-pre-wrap">{publication.caption}</p>
          </section>}
        </article>
      </div>
      <aside className={styles.panel} aria-label="Aprovação da publicação">
        {!mobile && details}
        <p className="mb-2 text-body-small text-foreground-secondary">A aprovação não publica nas redes sociais.</p>
        {media.notice}
        <Actions decide={decide} ready={media.ready} />
      </aside>
    </main>
  </Frame>;
}

function Approval({ token, id }: { token: string; id?: string }) {
  const local = useStore(state => !isDatabaseDataMode && token
    ? state.publications.find(item => item.approvalToken === token) : undefined);
  const [result, setResult] = useState<Review>();
  const [expired, setExpired] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isDatabaseDataMode || !token) return;
    let active = true;
    readPublicApproval(token).then(value => {
      if (active) setResult(value);
    }).catch(() => { if (active) setResult('retry'); });
    return () => { active = false; };
  }, [token, attempt]);

  const publication = isDatabaseDataMode ? result : local;
  const deadline = typeof publication === 'object' && publication?.approvalLinkExpiresAt;
  useEffect(() => {
    if (!deadline || !Number.isFinite(Date.parse(deadline))) return;
    const delay = Date.parse(deadline) - Date.now();
    const timeout = window.setTimeout(() => setExpired(true), Math.max(0, delay));
    return () => window.clearTimeout(timeout);
  }, [deadline]);

  if (token && isDatabaseDataMode && result === undefined) return <Loading />;
  if (publication === 'retry') return <Notice title="Não foi possível carregar a publicação">
    <p>Aguarde alguns instantes e tente de novo.</p>
    <Button onClick={() => { setResult(undefined); setAttempt(value => value + 1); }}>Tentar novamente</Button>
  </Notice>;
  if (expired || publication === 'expired' || publication?.approvalLinkStatus === 'expired') {
    return <Notice status="expired" title="O prazo de aprovação terminou">
      <p>Peça um novo link à agência para revisar a publicação.</p>
    </Notice>;
  }
  if (!token || !publication || publication.approvalToken !== token || (id && id !== publication.id)
    || publication.archivedAt || publication.status === 'archived' || publication.approvalLinkStatus === 'not_created') {
    return <Notice title="Publicação não encontrada"><p>Confira o link ou peça um novo à agência.</p></Notice>;
  }
  if (publication.status === 'approved' || publication.approvalLinkStatus === 'approved') {
    return <Notice status="approved" title="Publicação aprovada">
      <p>A agência ainda precisa publicar nas redes sociais.</p>
      <p>{publication.companyName ? `Aprovação registrada para ${publication.companyName}.` : 'Aprovação registrada.'}</p>
    </Notice>;
  }
  if (publication.status === 'changes_requested' || publication.approvalLinkStatus === 'changes_requested') {
    const comment = publication.clientComments || publication.clientFeedback;
    return <Notice status="changes_requested" title="Ajustes solicitados">
      <p>{publication.companyName ? `Solicitação registrada para ${publication.companyName}.` : 'Solicitação registrada.'}</p>
      {comment && <blockquote className="whitespace-pre-wrap border-l-2 border-border-strong pl-4">{comment}</blockquote>}
    </Notice>;
  }
  if (publication.status !== 'pending_approval' || (deadline && !Number.isFinite(Date.parse(deadline)))) {
    return <Notice title="Publicação indisponível"><p>Peça um novo link à agência.</p></Notice>;
  }

  return <Pending publication={{ ...publication, revision: publication.revision ?? 0, approvalToken: token }} decide={async (status, feedback) => {
    if (deadline && Date.parse(deadline) <= Date.now()) {
      setExpired(true);
      return false;
    }
    if (!isDatabaseDataMode) {
      const store = useStore.getState();
      if (status === 'approved') store.approvePublicationByToken(publication.id, token);
      else store.requestPublicationChangesByToken(publication.id, token, feedback);
      return useStore.getState().publications.some(item => item.approvalToken === token && item.status === status);
    }
    const response = status === 'approved'
      ? await approvePublicationByTokenAction(token, publication.revision ?? 0)
      : await requestPublicationChangesByTokenAction(token, feedback, publication.revision ?? 0);
    if (!response.success) throw new DecisionError(response.error || 'Não foi possível confirmar o envio. Tente novamente.');
    setResult({ ...publication, revision: publication.revision ?? 0, approvalToken: token, status, approvalLinkStatus: status, clientComments: feedback || undefined });
    return true;
  }} />;
}

function subscribeToFragment(change: () => void) {
  window.addEventListener('hashchange', change);
  return () => window.removeEventListener('hashchange', change);
}

function ApprovalContent() {
  const params = useParams<{ id?: string; token?: string }>();
  const search = useSearchParams();
  const mounted = useMounted();
  const fragment = useSyncExternalStore(subscribeToFragment, () => window.location.hash.slice(1), () => '');
  const token = fragment || (!isDatabaseDataMode ? params.token || search.get('token') || '' : '');
  return mounted ? <Approval key={token} token={token} id={params.id} /> : <Loading />;
}

export default function PublicationApprovalPage() {
  return <Suspense fallback={<Loading />}><ApprovalContent /></Suspense>;
}
