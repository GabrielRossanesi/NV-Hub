'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, CalendarDays } from 'lucide-react';
import Link from 'next/link';
import Badge from '../../components/ui/badge';
import Input from '../../components/ui/input';
import Button from '../../components/ui/button';
import EmptyState from '../../components/ui/empty-state';
import Logo from '../../components/ui/logo';
import { formatDateBR } from '../../lib/date';

type Publication = { id: string; caption: string; image: string | null; embeddedImage: boolean; date: string; status: string; comment: string | null; approval: string | null };
type PortalData = { name: string; month: string; truncated: boolean; publications: Publication[] };
const labels = { pending_approval: 'Aguardando aprovação', approved: 'Aprovada', changes_requested: 'Alteração solicitada', published: 'Publicada', posted: 'Publicada' } as Record<string, string>;

function PortalPreview({ publication, month, getToken }: { publication: Publication; month: string; getToken: () => string }) {
  const element = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<string | null>(publication.image);
  useEffect(() => {
    if (!publication.embeddedImage || !element.current) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    const watch = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      watch.disconnect();
      void fetch('/api/client-portal', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ month, token: getToken(), preview: publication.id }),
      }).then(async response => {
        if (!response.ok) return;
        const file = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(file);
        setSource(objectUrl);
      }).catch(() => {});
    }, { rootMargin: '120px' });
    watch.observe(element.current);
    return () => { watch.disconnect(); controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [month, getToken, publication.embeddedImage, publication.id]);
  if (!publication.embeddedImage && !source) return null;
  return <div ref={element} className={source ? '' : 'h-20 bg-surface-subtle'}>
    {source && (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={source} alt="Prévia da publicação" loading="lazy" referrerPolicy="no-referrer" className="max-h-64 w-full bg-surface-subtle object-contain" />
    )}
  </div>;
}

export default function PortalView() {
  const token = useRef('');
  const getToken = useCallback(() => token.current, []);
  const pending = useRef<AbortController>(null);
  const [data, setData] = useState<PortalData | null>(null);
  const [month, setMonth] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const load = useCallback(async (targetMonth?: string) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError('');
    try {
      if (!token.current) { setError('Abra o link enviado pela equipe para acessar seu portal.'); return; }
      const response = await fetch('/api/client-portal', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: token.current, month: targetMonth }), signal: controller.signal });
      const result = await response.json();
      if (!response.ok) { setError(result.error || 'Não foi possível carregar o portal.'); setData(null); return; }
      setData(result);
      setMonth(result.month);
    } catch {
      if (!controller.signal.aborted) setError('A conexão foi interrompida. Tente novamente.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const open = () => { token.current = window.location.hash.slice(1); void load(); };
    window.addEventListener('hashchange', open);
    queueMicrotask(open);
    return () => { window.removeEventListener('hashchange', open); pending.current?.abort(); };
  }, [load]);
  return <main className="min-h-dvh bg-background px-4 py-6 text-foreground sm:px-8 sm:py-10">
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex items-center justify-between border-b border-border pb-4"><Logo /><span className="text-sm font-medium text-foreground-muted">Portal do cliente</span></header>
      {error && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface p-4">
        <p role="alert" className="text-sm text-danger">{error}</p>
        {!data && <Link className="text-sm font-semibold text-primary hover:underline" href="/portal/entrar">Entrar com e-mail</Link>}
        {month && <Button variant="outline" size="sm" onClick={() => void load(month)}>Tentar novamente</Button>}
      </div>}
      {busy && <p role="status" className="text-sm text-foreground-muted">Carregando publicações…</p>}
      {data && <section className="space-y-4" aria-busy={busy}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h1 className="break-words text-page-title font-semibold tracking-tight">{data.name}</h1><p className="mt-1 text-sm text-foreground-muted">Publicações e decisões de aprovação.</p></div>
          <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void load(month); }}>
            <Input label="Mês das publicações" type="month" value={month} onChange={event => setMonth(event.target.value)} required />
            <Button type="submit" variant="outline" disabled={busy}>Consultar</Button>
          </form>
        </div>
        {data.publications.length ? <ul className="grid gap-4 sm:grid-cols-2">
          {data.publications.map(publication => <li key={publication.id} className="overflow-hidden rounded-lg border border-border bg-surface">
            <PortalPreview publication={publication} month={data.month} getToken={getToken} />
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant={publication.status === 'changes_requested' ? 'warning' : publication.status === 'pending_approval' ? 'info' : 'success'}>{labels[publication.status]}</Badge>
                <time dateTime={publication.date} className="flex items-center gap-1 text-caption text-foreground-muted"><CalendarDays className="size-4" aria-hidden="true" />{formatDateBR(publication.date)}</time>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm">{publication.caption}</p>
              {publication.comment && <blockquote className="rounded-md bg-surface-subtle p-3 text-sm text-foreground-muted">{publication.comment}</blockquote>}
              {publication.approval ? <a href={publication.approval} className="inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">Abrir aprovação <ArrowUpRight className="size-4" aria-hidden="true" /></a>
                : publication.status === 'pending_approval' && <p className="text-caption text-foreground-muted">Solicite um novo link de aprovação à equipe.</p>}
            </div>
          </li>)}
        </ul> : <EmptyState title="Nenhuma publicação neste mês" description="Selecione outro mês para consultar as publicações compartilhadas." />}
        {data.truncated && <p className="text-caption text-foreground-muted">Exibindo as primeiras 100 publicações deste mês.</p>}
      </section>}
    </div>
  </main>;
}
