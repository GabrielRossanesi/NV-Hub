'use client';

import { ArrowUpRight, CheckSquare } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import Badge from '../../components/ui/badge';
import Button from '../../components/ui/button';
import EmptyState from '../../components/ui/empty-state';
import { PageHeader } from '../../components/ui/page-header';
import { formatDateBR } from '../../lib/date';
import { changeWorkspaceState } from './workspace-actions';

export type WorkItem = { id: string; title: string; description?: string; category: string; href: string; date: string; tone: 'danger' | 'warning' | 'info' };

export default function WorkQueue({ workspaceId, items, initialResolved, personal }: {
  workspaceId: string; items: WorkItem[]; initialResolved: string[]; personal: boolean;
}) {
  const [resolved, setResolved] = useState(initialResolved);
  const [showResolved, setShowResolved] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const visible = items.filter(item => resolved.includes(item.id) === showResolved);
  async function toggle(id: string) {
    setBusy(id); setError('');
    try {
      const result = await changeWorkspaceState(workspaceId, { kind: 'resolve', id, resolved: !showResolved });
      if (result.ok) setResolved(result.state.resolved);
      else setError(result.error);
    } catch { setError('A conexão foi interrompida. Tente novamente.'); }
    finally { setBusy(''); }
  }
  return <div className="space-y-5">
    <PageHeader variant="operational" title="Pendências" description="Tarefas, publicações e retornos de leads que precisam de acompanhamento." />
    {personal && <div className="flex gap-2">
      <Button variant={showResolved ? 'outline' : 'primary'} aria-pressed={!showResolved} onClick={() => setShowResolved(false)}>Abertas</Button>
      <Button variant={showResolved ? 'primary' : 'outline'} aria-pressed={showResolved} onClick={() => setShowResolved(true)}>Resolvidas</Button>
    </div>}
    {error && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error}</p>}
    {visible.length ? <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
      {visible.map(item => <li key={item.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Link href={item.href} className="inline-flex max-w-full items-center gap-1.5 break-words font-semibold hover:text-primary hover:underline">{item.title}<ArrowUpRight className="size-4 shrink-0" aria-hidden="true" /></Link>
          {item.description && <p className="mt-1 break-words text-caption text-foreground-muted">{item.description}</p>}
          <div className="mt-1.5 flex flex-wrap items-center gap-2"><Badge variant={item.tone}>{item.category}</Badge>
            {item.date && <span className="text-caption text-foreground-muted">{formatDateBR(item.date)}</span>}</div>
        </div>
        {personal && <Button variant="outline" size="sm" className="w-fit shrink-0" disabled={!!busy} isLoading={busy === item.id} onClick={() => void toggle(item.id)}>
          {showResolved ? 'Reabrir pendência' : 'Marcar como resolvida'}
        </Button>}
      </li>)}
    </ul> : <EmptyState icon={<CheckSquare className="size-5" />} title={showResolved ? 'Nenhuma pendência resolvida' : 'Nenhuma pendência aberta'} />}
    {personal && <p className="text-caption text-foreground-muted">Resolver aqui atualiza sua fila pessoal. O registro mantém seu estado no módulo de origem.</p>}
  </div>;
}
