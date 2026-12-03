'use client';

import { Bookmark } from 'lucide-react';
import { useState } from 'react';
import { changeWorkspaceState } from '../../app/pendencias/workspace-actions';
import { useDatabaseTenantContext } from '../../hooks/useDatabaseTenantContext';
import type { SavedView, ViewFilters, ViewModule } from '../../lib/workspace-views';
import Button from './button';
import Input from './input';
import Modal from './modal';
import Select from './select';

export default function SavedViews({ module, initial, initialDefault, filters, onApply }: {
  module: ViewModule; initial: SavedView[]; initialDefault?: string; filters: ViewFilters; onApply: (filters: ViewFilters) => void;
}) {
  const { context } = useDatabaseTenantContext();
  const [views, setViews] = useState(initial);
  const [selected, setSelected] = useState('');
  const [defaultId, setDefaultId] = useState(initialDefault ?? '');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!context || context.supportMode) return null;
  const workspaceId = context.organization.id;
  async function update(kind: 'save' | 'delete' | 'default') {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await changeWorkspaceState(workspaceId, kind === 'delete'
        ? { kind: 'delete', module, id: selected }
        : kind === 'default' ? { kind: 'default', module, id: selected === defaultId ? null : selected }
          : { kind: 'save', module, name, filters });
      if (!result.ok) { setError(result.error); return; }
      const next = result.state.views[module] ?? [];
      setViews(next);
      const nextDefault = result.state.defaultViews[module] ?? '';
      setDefaultId(nextDefault);
      if (kind !== 'default') setSelected(kind === 'delete' ? '' : next.find(view => view.name.toLowerCase() === name.trim().toLowerCase())?.id ?? '');
      setMessage(kind === 'delete' ? 'Visão excluída.' : kind === 'save' ? 'Visão salva.'
        : nextDefault ? 'Visão definida como padrão.' : 'Visão padrão removida.');
      setOpen(false);
    } catch { setError('A conexão foi interrompida. Tente novamente.'); }
    finally { setBusy(false); }
  }
  return <div className="flex flex-wrap items-end gap-2">
    {views.length > 0 && <div className="w-full sm:w-48"><Select label="Visões salvas" placeholder="Selecionar visão" value={selected} disabled={busy}
      options={views.map(view => ({ value: view.id, label: view.id === defaultId ? `${view.name} · Padrão` : view.name }))} onChange={event => {
        setSelected(event.target.value);
        const view = views.find(item => item.id === event.target.value);
        if (view) onApply(view.filters);
      }} /></div>}
    <Button variant="outline" disabled={busy} onClick={() => {
      setName(views.find(view => view.id === selected)?.name ?? ''); setError(''); setMessage(''); setOpen(true);
    }}><Bookmark className="mr-1.5 size-4" aria-hidden="true" /> Salvar filtros</Button>
    {selected && <>
      <Button variant="ghost" disabled={busy} onClick={() => void update('default')}>{selected === defaultId ? 'Remover como padrão' : 'Usar ao abrir'}</Button>
      <Button variant="ghost" disabled={busy} onClick={() => void update('delete')}>Excluir visão</Button>
    </>}
    {message && <span role="status" className="text-sm text-success">{message}</span>}
    {!open && error && <span role="alert" className="text-sm text-danger">{error}</span>}
    <Modal isOpen={open} onClose={() => { if (!busy) setOpen(false); }} title="Salvar visão" description="Os filtros ficam disponíveis para você neste espaço de trabalho.">
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); void update('save'); }}>
        <Input label="Nome da visão" value={name} required maxLength={60} disabled={busy} onChange={event => setName(event.target.value)} error={error} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" type="button" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
          <Button type="submit" isLoading={busy}>Salvar visão</Button>
        </div>
      </form>
    </Modal>
  </div>;
}
