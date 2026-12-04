'use client';

import { useState } from 'react';
import { Layers, Plus } from 'lucide-react';
import { changeCompanyServices, getCompanyServices } from '../clientes/service-actions';
import { suggestedServiceNames, type CatalogChange } from '../../lib/company-services';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import Modal from '../../components/ui/modal';

type Catalog = Awaited<ReturnType<typeof getCompanyServices>>;

export default function CompanyServiceCatalog({ organizationId, initial, canManage }: {
  organizationId: string;
  initial: Catalog;
  canManage: boolean;
}) {
  const [catalog, setCatalog] = useState(initial);
  const [editor, setEditor] = useState<{ id?: string; name: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const services = catalog.success ? catalog.services : [];
  const openEditor = (entry: typeof editor) => {
    setError(''); setMessage(''); setEditor(entry);
  };

  async function update(change: CatalogChange, confirmation: string) {
    setPending(true); setError(''); setMessage('');
    try {
      const result = await changeCompanyServices(organizationId, change);
      if (!result.success) { setError(result.error); return; }
      setCatalog(result);
      setEditor(null);
      setMessage(confirmation);
    } catch {
      setError('Não foi possível atualizar o catálogo. Tente novamente.');
    } finally {
      setPending(false);
    }
  }

  async function reload() {
    setPending(true); setError('');
    try { setCatalog(await getCompanyServices(organizationId)); }
    catch { setError('Não foi possível carregar o catálogo. Tente novamente.'); }
    finally { setPending(false); }
  }

  return <section id="catalogo-servicos" aria-labelledby="catalogo-servicos-titulo" className="scroll-mt-24 space-y-5 border-b border-border pb-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="catalogo-servicos-titulo" className="flex items-center gap-2 text-section-title font-semibold">
          <Layers className="size-4 shrink-0 text-primary" aria-hidden="true" /> Catálogo de serviços
        </h2>
        <p className="mt-1 text-sm text-foreground-muted">Cadastre os serviços da empresa para selecionar os contratados no perfil de cada cliente ativo.</p>
      </div>
      {canManage && catalog.success && services.length > 0 && <Button type="button" size="sm" disabled={pending} onClick={() => openEditor({ name: '' })}>
        <Plus className="mr-1.5 size-4" aria-hidden="true" /> Novo serviço
      </Button>}
    </div>

    {!catalog.success ? <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
      <p role="alert" className="text-sm text-danger">{catalog.error}</p>
      <Button variant="outline" size="sm" isLoading={pending} onClick={() => void reload()}>Tentar novamente</Button>
    </div> : services.length ? <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
      {services.map(service => <li key={service.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{service.name}</p>
          {!service.active && <p className="mt-0.5 text-xs text-foreground-muted">Inativo no catálogo</p>}
        </div>
        {canManage && <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" disabled={pending} aria-label={`Editar ${service.name}`} onClick={() => openEditor(service)}>Editar</Button>
          <Button variant="outline" size="sm" disabled={pending} aria-label={`${service.active ? 'Desativar' : 'Reativar'} ${service.name}`}
            onClick={() => void update({ type: 'availability', id: service.id, active: !service.active },
              service.active ? 'Serviço desativado. Os vínculos existentes foram mantidos.' : 'Serviço disponível para novos vínculos.')}>
            {service.active ? 'Desativar' : 'Reativar'}
          </Button>
        </div>}
      </li>)}
    </ul> : <div className="space-y-3 rounded-lg border border-border bg-surface p-4 sm:p-5">
      <p className="text-sm font-medium">Nenhum serviço cadastrado</p>
      {canManage && <>
        <p className="text-sm text-foreground-muted">{suggestedServiceNames.join(' · ')}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" isLoading={pending} onClick={() => void update({ type: 'suggestions' }, 'Serviços sugeridos adicionados ao catálogo.')}>Adicionar serviços sugeridos</Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => openEditor({ name: '' })}>Novo serviço</Button>
        </div>
      </>}
    </div>}

    {!editor && error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <p role="status" className="text-sm text-success empty:sr-only">{message}</p>

    <Modal isOpen={editor !== null} onClose={() => { if (!pending) openEditor(null); }} title={editor?.id ? 'Editar serviço' : 'Novo serviço'}>
      {editor && <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        if (!pending) void update({ type: 'save', ...editor }, 'Serviço salvo no catálogo.');
      }}>
        <Input label="Nome do serviço" value={editor.name} minLength={2} maxLength={100} required disabled={pending}
          onChange={event => { setEditor({ ...editor, name: event.currentTarget.value }); setError(''); }} />
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" disabled={pending} onClick={() => openEditor(null)}>Cancelar</Button>
          <Button type="submit" isLoading={pending}>Salvar serviço</Button>
        </div>
      </form>}
    </Modal>
  </section>;
}
