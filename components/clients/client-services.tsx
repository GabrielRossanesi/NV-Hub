'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Layers } from 'lucide-react';
import { getClientServices, saveClientServices } from '../../app/clientes/service-actions';
import Button from '../ui/button';
import Modal from '../ui/modal';
import { useUnsaved } from '../../hooks/useUnsaved';
import ClientOnboarding from './client-onboarding';

async function loadServices(organizationId: string, clientId: string) {
  try { return await getClientServices(organizationId, clientId); }
  catch { return { success: false as const, error: 'Não foi possível carregar os serviços. Tente novamente.' }; }
}

export default function ClientServices({ organizationId, clientId, canPrepareOnboarding, onSaved, onViewTasks }: {
  organizationId: string;
  clientId: string;
  canPrepareOnboarding: boolean;
  onSaved: () => void;
  onViewTasks: () => void;
}) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadServices>> | null>(null);
  const [draft, setDraft] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const data = result?.success ? result.data : null;
  const options = [...new Map([...(data?.assigned ?? []), ...(data?.available ?? [])].map(service => [service.id, service])).values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const assigned = data?.assigned ?? [];
  const changed = draft && (draft.size !== assigned.length || assigned.some(service => !draft.has(service.id)));

  useUnsaved(!!changed);
  const discard = () => !changed || window.confirm('Descartar as alterações na seleção de serviços?');

  useEffect(() => {
    let mounted = true;
    void loadServices(organizationId, clientId).then(next => { if (mounted) setResult(next); });
    return () => { mounted = false; };
  }, [organizationId, clientId]);

  async function reload() {
    if (busy || !discard()) return;
    setBusy(true); setError('');
    try {
      const next = await loadServices(organizationId, clientId);
      if (draft && !next.success) { setError(next.error); return; }
      setResult(next);
      if (draft) {
        const editable = next.success && next.data.canManage && (next.data.assigned.length > 0 || next.data.available.length > 0);
        setDraft(editable ? new Set(next.data.assigned.map(service => service.id)) : null);
        setMessage(editable ? 'Seleção atualizada. Revise os serviços antes de salvar.' : '');
      }
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!draft || !changed || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const next = await saveClientServices(organizationId, clientId, [...draft], assigned.map(service => service.id));
      if (!next.success) { setError(next.error); return; }
      setResult(next);
      setDraft(null);
      setMessage('Serviços contratados atualizados.');
      onSaved();
    } catch {
      setError('Não foi possível atualizar os serviços. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  function openSelection() {
    setMessage(''); setError(''); setDraft(new Set(assigned.map(service => service.id)));
  }

  function closeSelection() {
    if (busy || !discard()) return;
    setMessage(''); setError(''); setDraft(null);
  }

  return <section aria-labelledby="servicos-contratados" className="space-y-4 rounded-lg border border-border bg-surface p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="servicos-contratados" className="flex items-center gap-2 text-section-title font-semibold">
          <Layers className="size-4 shrink-0 text-primary" aria-hidden="true" /> Serviços contratados
        </h2>
        {data && !assigned.length && <p className="mt-1 text-sm text-foreground-muted">Nenhum serviço vinculado a este cliente.{canPrepareOnboarding && ' Vincule um serviço para preparar o onboarding.'}</p>}
      </div>
      {data?.canManage && options.length > 0 && <Button type="button" variant="outline" size="sm" onClick={openSelection}>Editar serviços</Button>}
    </div>
    {!result && <p role="status" className="text-sm text-foreground-muted">Carregando serviços…</p>}
    {result && !result.success && <div className="flex flex-wrap items-center gap-3">
      <p role="alert" className="text-sm text-danger">{result.error}</p>
      <Button variant="outline" size="sm" isLoading={busy} onClick={() => void reload()}>Tentar novamente</Button>
    </div>}
    {assigned.length > 0 && <ul className="flex flex-wrap gap-2">
      {assigned.map(service => <li key={service.id} className="max-w-full break-words rounded-md border border-border bg-surface-subtle px-2.5 py-1.5 text-sm">
        {service.name}{!service.active && <span className="text-xs text-foreground-muted"> · Inativo no catálogo</span>}
      </li>)}
    </ul>}
    {data && !data.isActive && <p className="text-sm text-foreground-muted">Os serviços podem ser editados quando o cliente estiver ativo.</p>}
    {data?.canManage && !options.length && <p className="text-sm text-foreground-muted">Adicione ou reative serviços em <Link href="/configuracoes#catalogo-servicos" className="text-primary underline underline-offset-2">Configurações da empresa</Link> para vinculá-los aqui.</p>}
    {!draft && <p role="status" className="text-sm text-success empty:sr-only">{message}</p>}
    {canPrepareOnboarding && assigned.length > 0 && <ClientOnboarding organizationId={organizationId} clientId={clientId}
      onGenerated={onSaved} onViewTasks={onViewTasks} />}

    <Modal isOpen={draft !== null} onClose={closeSelection} title="Editar serviços contratados"
      description="Marque os serviços contratados por este cliente.">
      {draft && <form className="space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
        <fieldset disabled={busy} className="divide-y divide-border rounded-lg border border-border">
          <legend className="sr-only">Serviços do cliente</legend>
          {options.map(service => <label key={service.id} className="flex cursor-pointer items-start gap-3 px-3 py-3 text-sm transition-colors hover:bg-surface-subtle">
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={draft.has(service.id)} onChange={event => {
              const checked = event.currentTarget.checked;
              setDraft(previous => {
                const next = new Set(previous);
                if (checked) next.add(service.id);
                else next.delete(service.id);
                return next;
              });
            }} />
            <span className="min-w-0 break-words font-medium">{service.name}
              {!service.active && <span className="mt-0.5 block text-xs font-normal text-foreground-muted">Inativo no catálogo</span>}
            </span>
          </label>)}
        </fieldset>
        {error && <div className="space-y-2">
          <p role="alert" className="text-sm text-danger">{error}</p>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void reload()}>Atualizar seleção</Button>
        </div>}
        <p role="status" className="text-sm text-foreground-muted empty:hidden">{message}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={busy} onClick={closeSelection}>Cancelar</Button>
          <Button type="submit" disabled={!changed} isLoading={busy}>Salvar serviços</Button>
        </div>
      </form>}
    </Modal>
  </section>;
}
