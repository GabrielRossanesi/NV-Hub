'use client';

import { useState } from 'react';
import { useFormOrganization } from '../../hooks/useFormOrganization';
import { getPublicationHistory } from '../../app/publicacoes/actions';
import type { HistoryEvent } from '../../lib/publication-history';
import Button from './button';

const labels: Record<string, string> = {
  approved: 'Aprovação registrada', changes_requested: 'Ajustes solicitados', comment: 'Comentário', legacy: 'Manifestação anterior',
};

export function DecisionList({ rows }: { rows: HistoryEvent[] }) {
  if (!rows.length) return <p className="text-sm text-foreground-muted">Nenhuma decisão registrada.</p>;
  return <ul className="max-h-80 divide-y divide-border overflow-auto text-left">{rows.map(event =>
    <li key={event.id} className="space-y-1 py-3 text-sm wrap-anywhere">
      <p className="font-medium">{labels[event.decision]} · {event.revision ? 'Revisão ' + event.revision : 'Revisão não identificada'}</p>
      <p className="text-xs text-foreground-muted">{event.channel === 'public' ? 'Link público · Anônimo'
        : event.channel === 'portal' ? 'Portal · ' + (event.authorName || 'Usuário autenticado') : 'Origem não identificada'}
        {' · '}{event.createdAt?.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) ?? 'Data desconhecida'}</p>
      {event.comment && <p className="whitespace-pre-wrap">{event.comment}</p>}
    </li>)}</ul>;
}

export default function PublicationHistory({ item, clientId }: { item: { id: string; revision?: number }; clientId?: string }) {
  const organization = useFormOrganization();
  const [history, setHistory] = useState<{ rows: HistoryEvent[]; more: boolean; page: number }>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!item.revision) return null;
  async function read(page: number) {
    setBusy(true);
    setError(false);
    try {
      const result = await getPublicationHistory(item.id, organization, page, clientId);
      if (!result) setError(true);
      else setHistory({ ...result, page });
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <details className="min-w-0 text-xs" onToggle={event => {
    if (event.currentTarget.open && !busy) void read(0);
  }}>
    <summary className="cursor-pointer py-2 font-medium text-primary">Histórico de aprovação · Revisão {item.revision}</summary>
    {busy ? <p role="status">Carregando…</p> : error ? <p role="alert">Histórico indisponível. Confira a empresa e tente novamente.</p>
      : history && <><DecisionList rows={history.rows} />
        {!!history.page && <Button type="button" variant="ghost" onClick={() => read(history.page - 1)}>Mais recentes</Button>}
        {history.more && <Button type="button" variant="ghost" onClick={() => read(history.page + 1)}>Mais antigos</Button>}</>}
  </details>;
}
