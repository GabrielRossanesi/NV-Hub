'use client';

import { useEffect, useState } from 'react';
import Button from './button';

type WindowInfo = { total: number; page: number; pages: number };

// The initial result belongs only to this mount. Never reuse it after a mutation
// or a filter change. A late server action cannot replace a different request.
export function useServerPage<Q, T extends WindowInfo>(initial: T | undefined, query: Q,
  request: (query: Q, page: number) => Promise<T>, enabled = !!initial, initialQuery: Q = query) {
  const key = JSON.stringify(query);
  const [cursor, setCursor] = useState({ key: JSON.stringify(initialQuery), page: 1, revision: 0 });
  if (cursor.key !== key) setCursor({ key, page: 1, revision: cursor.revision + 1 });
  const [result, setResult] = useState({ cursor, data: initial, error: false });
  const [seed, setSeed] = useState(initial);
  if (seed !== initial) {
    setSeed(initial);
    if (cursor.revision === 0 && cursor.page === 1) setResult({ cursor, data: initial, error: false });
    else setCursor({ ...cursor, revision: cursor.revision + 1 });
  }
  const pending = enabled && (result.cursor !== cursor || (!result.data && !result.error));
  useEffect(() => {
    if (!pending) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const data = await request(JSON.parse(cursor.key), cursor.page);
        if (current) setResult({ cursor, data, error: false });
      } catch {
        if (current) setResult({ cursor, data: undefined, error: true });
      }
    }, cursor.page === 1 && cursor.revision > 0 ? 160 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [pending, cursor, request]);
  // Keep filters mounted while typing, but never reuse a record across scopes.
  const previous = JSON.parse(result.cursor.key);
  const next = JSON.parse(key);
  const sameScope = ['org', 'clientId', 'id', 'tab'].every(field => previous?.[field] === next?.[field]);
  const data = enabled && sameScope ? result.data : undefined;
  const go = (page: number) => setCursor(prev => ({ ...prev, page, revision: prev.revision + 1 }));
  const reload = () => setCursor(prev => ({ ...prev, revision: prev.revision + 1 }));
  const controls = !enabled ? null : pending ? <p role="status">Atualizando…</p> : result.error ?
    <div role="alert">Falha ao atualizar. <Button type="button" onClick={reload}>Tentar novamente</Button></div> :
    data && data.pages > 1 ? <nav aria-label="Paginação" className="flex flex-wrap items-center justify-center gap-3 py-3 text-sm">
      <Button type="button" variant="outline" size="sm" disabled={data.page <= 1} onClick={() => go(data.page - 1)}>Anterior</Button>
      <span aria-live="polite">{data.page} de {data.pages} · {data.total} registros</span>
      <Button type="button" variant="outline" size="sm" disabled={data.page >= data.pages} onClick={() => go(data.page + 1)}>Próxima</Button>
    </nav> : null;
  return { data, controls, pending, reload, go, error: result.error };
}
