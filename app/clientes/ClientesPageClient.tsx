'use client';

import { useWriteIntent } from '../../hooks/useWriteIntent';
import { useOperationNotifications } from '../../hooks/useOperationNotifications';

import { useFormOrganization } from '../../hooks/useFormOrganization';
import { useWritePermission } from '../../hooks/useWritePermission';
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { Plus, Building2, SearchCode, Edit3, Archive, RotateCcw, ArrowRight, Mail, Phone } from 'lucide-react';
import { useTenantStore } from '../../lib/store';
import { useMounted } from '../../hooks/useMounted';
import { PageHeader as UIHeader } from '../../components/ui/page-header';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import Textarea from '../../components/ui/textarea';
import Select from '../../components/ui/select';
import Modal from '../../components/ui/modal';
import Table, { TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../components/ui/table';
import StatusBadge from '../../components/ui/status-badge';
import EmptyState from '../../components/ui/empty-state';
import ErrorState from '../../components/ui/error-state';
import PageLoadingSkeleton from '../../components/ui/page-loading-skeleton';
import SearchInput from '../../components/ui/search-input';
import TableToolbar from '../../components/ui/table-toolbar';
import Dropdown from '../../components/ui/dropdown';
import { ClientStatus, Client } from '../../types';
import { isDatabaseDataMode } from '../../lib/data-mode';
import CnpjDocumentField from '../../components/cnpj-document-field';
import type { CnpjCompany } from '../../lib/cnpj';
import { getClients, createClient, updateClient, archiveClient, restoreClient, getTenantMembers } from './actions';
import SavedViews from '../../components/ui/saved-views';
import { emptyFilters, type SavedView, type ViewFilters } from '../../lib/workspace-views';
import { formatDateBR } from '../../lib/date';

type ClientFilter = 'all' | 'portfolio' | ClientStatus;
type ClientSignal = { next: { title: string; date: string } | null; late: number; pending: number };

function ClientSignals({ value }: { value?: ClientSignal }) {
  if (!value) return null;
  const parts = [value.next ? `${formatDateBR(value.next.date)} · ${value.next.title}` : '',
    value.late ? `${value.late} em atraso` : '', value.pending ? `${value.pending} para aprovar` : ''].filter(Boolean);
  return parts.length ? <p className="mt-1 break-words text-caption text-foreground-muted">{parts.join(' · ')}</p> : null;
}

const clientStatusLabels: Record<ClientFilter, string> = {
  all: 'Todos',
  portfolio: 'Carteira ativa',
  lead: 'Leads',
  onboarding: 'Onboarding',
  active: 'Ativos',
  inactive: 'Inativos',
  archived: 'Arquivados',
};

function getClientInitials(companyName: string) {
  return companyName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0])
    .join('')
    .toUpperCase() || 'CL';
}

export default function ClientesPageClient({
  initialClients,
  initialMembers,
  initialFilters = emptyFilters,
  signals = {},
  savedViews = [],
  defaultView,
}: {
  initialClients?: Client[];
  initialMembers?: { id: string; name: string }[];
  initialFilters?: ViewFilters;
  signals?: Record<string, ClientSignal>;
  savedViews?: SavedView[];
  defaultView?: string;
}) {
  const mounted = useMounted();
  const expectedOrg = useFormOrganization();
  const intent = useWriteIntent();
  const canWrite = useWritePermission('clients');
  const isDatabaseMode = isDatabaseDataMode;

  // Sandbox Store
  const sandboxStore = useTenantStore();

  // Database States
  const [dbClients, setDbClients] = useState<Client[]>(initialClients ?? []);
  const [dbMembers, setDbMembers] = useState<{ id: string; name: string }[]>(initialMembers ?? []);
  const [isLoading, setIsLoading] = useState(isDatabaseMode && initialClients === undefined);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Common UI States
  const [searchTerm, setSearchTerm] = useState(initialFilters.search);
  const [statusFilter, setStatusFilter] = useState<ClientFilter>(initialFilters.status as ClientFilter);
  const [formDirty, setFormDirty] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [archivingClient, setArchivingClient] = useState<Client | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [formChecked, setFormChecked] = useState(false);
  const [actionError, setActionError] = useState('');
  const [feedback, setFeedback] = useState('');

  useOperationNotifications({ busy: isSaving, error: formError || actionError, success: feedback });

  // Form States
  const [nome, setNome] = useState('');
  const [empresa, setEmpresa] = useState('');
  const [cnpj, setCnpj] = useState('');
  const [telefone, setTelefone] = useState('');
  const [email, setEmail] = useState('');
  const [responsavel, setResponsavel] = useState(isDatabaseDataMode ? '' : 'Ana Silva');
  const [status, setStatus] = useState<ClientStatus>('lead');
  const [observacoes, setObservacoes] = useState('');
  const fieldErrors = {
    company: !empresa.trim() ? 'Informe a razão social ou o nome da empresa.' : '',
    contact: !nome.trim() ? 'Informe o nome do contato principal.' : '',
    email: email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? 'Informe um e-mail válido.'
      : !isDatabaseMode && !email.trim() ? 'Informe o e-mail do contato.' : '',
  };

  const [isCnpjSearching, setIsCnpjSearching] = useState(false);
  const applyCnpjData = useCallback((data: CnpjCompany) => {
    setEmpresa(current => current.trim() ? current : data.companyName);
    setEmail(current => current.trim() ? current : data.email);
    setTelefone(current => current.trim() ? current : data.phone);
    setObservacoes(current => current.trim() ? current : data.address ? `Endereço: ${data.address}` : '');
  }, []);

  // CNPJ search simulation states
  const [cnpjSearchMessage, setCnpjSearchMessage] = useState<{ text: string; success: boolean } | null>(null);

  // Load clients in database mode
  const loadClients = useCallback(async () => {
    if (!isDatabaseMode) return;
    try {
      setLoadError(null);
      const [fetchedClients, fetchedMembers] = await Promise.all([
        getClients(true), // Include archived for client-side status filtering
        getTenantMembers(),
      ]);
      setDbClients(fetchedClients);
      setDbMembers(fetchedMembers);
    } catch (err) {
      console.error('Erro ao carregar dados do inquilino:', err);
      setLoadError(err instanceof Error ? err.message : 'Não foi possível carregar a carteira de clientes.');
    } finally {
      setIsLoading(false);
    }
  }, [isDatabaseMode]);

  useEffect(() => {
    let active = true;
    if (isDatabaseMode && initialClients === undefined) {
      const fetchInitial = async () => {
        try {
          setLoadError(null);
          const [fetchedClients, fetchedMembers] = await Promise.all([
            getClients(true),
            getTenantMembers(),
          ]);
          if (active) {
            setDbClients(fetchedClients);
            setDbMembers(fetchedMembers);
            setIsLoading(false);
          }
        } catch (err) {
          console.error('Erro ao carregar dados do inquilino inicialmente:', err);
          if (active) {
            setLoadError(err instanceof Error ? err.message : 'Não foi possível carregar a carteira de clientes.');
            setIsLoading(false);
          }
        }
      };
      fetchInitial();
    }
    return () => {
      active = false;
    };
  }, [isDatabaseMode, initialClients]);

  if ((!mounted && !isDatabaseMode) || (isDatabaseMode && isLoading && dbClients.length === 0)) {
    return <PageLoadingSkeleton variant="table" />;
  }

  // Active client list based on mode
  const activeClients = isDatabaseMode ? dbClients : sandboxStore.clients;

  // Filter clients locally
  const search = searchTerm.trim().toLocaleLowerCase('pt-BR');
  const documentSearch = /^[\d.\-\/\s]+$/.test(search) ? search.replace(/\D/g, '') : '';
  const filteredClients = activeClients.filter((client) => {
    const matchesSearch =
      client.name.toLocaleLowerCase('pt-BR').includes(search) ||
      client.companyName.toLocaleLowerCase('pt-BR').includes(search) ||
      client.email.toLocaleLowerCase('pt-BR').includes(search) ||
      Boolean(documentSearch && client.cnpj.replace(/\D/g, '').includes(documentSearch));

    // If 'all', hide archived ones in database mode
    const matchesStatus =
      statusFilter === 'all'
        ? client.commercialStatus !== 'archived'
        : statusFilter === 'portfolio' ? ['active', 'onboarding'].includes(client.commercialStatus) : client.commercialStatus === statusFilter;

    return matchesSearch && matchesStatus;
  });

  const portfolioClients = activeClients.filter(client => client.commercialStatus !== 'archived');
  const statusCounts: Record<ClientFilter, number> = {
    all: portfolioClients.length,
    portfolio: activeClients.filter(client => ['active', 'onboarding'].includes(client.commercialStatus)).length,
    lead: activeClients.filter(client => client.commercialStatus === 'lead').length,
    onboarding: activeClients.filter(client => client.commercialStatus === 'onboarding').length,
    active: activeClients.filter(client => client.commercialStatus === 'active').length,
    inactive: activeClients.filter(client => client.commercialStatus === 'inactive').length,
    archived: activeClients.filter(client => client.commercialStatus === 'archived').length,
  };
  const hasActiveFilters = searchTerm.trim().length > 0 || statusFilter !== 'all';

  const clearFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
  };

  // Handle CNPJ search simulation
  const handleCnpjSearch = () => {
    if (!cnpj) {
      setCnpjSearchMessage({ text: 'Digite um documento para consultar.', success: false });
      return;
    }

    const result = sandboxStore.simulateCnpjSearch(cnpj);
    if (!result) {
      setCnpjSearchMessage({ text: 'CNPJ não encontrado na base de teste.', success: false });
      return;
    }
    setEmpresa(result.companyName);
    setObservacoes(
      `Endereço: ${result.address}, ${result.city}-${result.state}\n` +
      `Situação Cadastral: ${result.status}\n` +
      `Atividade Principal: ${result.activity}\n` +
      (observacoes ? `\nObservações Adicionais:\n${observacoes}` : '')
    );
    setCnpjSearchMessage({ text: 'Dados de teste preenchidos.', success: true });
  };

  const handleOpenCreateModal = () => {
    intent.reset();
    setFormError('');
    setFormChecked(false);
    setEditingClient(null);
    setNome('');
    setEmpresa('');
    setCnpj('');
    setTelefone('');
    setEmail('');
    const defaultResponsavel = isDatabaseMode
      ? (dbMembers[0]?.name || '')
      : 'Ana Silva';
    setResponsavel(defaultResponsavel);
    setStatus('lead');
    setObservacoes('');
    setCnpjSearchMessage(null);
    setFormDirty(false);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (client: Client) => {
    setFormError('');
    setFormChecked(false);
    setEditingClient(client);
    setNome(client.name);
    setEmpresa(client.companyName);
    setCnpj(client.cnpj);
    setTelefone(client.phone);
    setEmail(client.email);
    setResponsavel(client.responsibleUser);
    setStatus(client.commercialStatus);
    setObservacoes(client.notes || '');
    setCnpjSearchMessage(null);
    setFormDirty(false);
    setIsModalOpen(true);
  };

  const handleArchiveClient = async () => {
    if (!archivingClient || isSaving || !canWrite) return;
    setFormError('');
    setFeedback('');
    setIsSaving(true);
    try {
      const res = await archiveClient(archivingClient.id, expectedOrg);
      if (!res.success) {
        setFormError(res.error || 'Não foi possível arquivar o cliente.');
        return;
      }
      await loadClients();
      setArchivingClient(null);
      setFeedback('Cliente arquivado.');
    } catch {
      setFormError('Não foi possível arquivar o cliente. Tente novamente.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRestoreClient = async (id: string) => {
    if (isSaving || !canWrite) return;
    setActionError('');
    setFeedback('');
    setIsSaving(true);
    try {
      const res = await restoreClient(id, expectedOrg);
      if (!res.success) {
        setActionError(res.error || 'Não foi possível restaurar o cliente.');
        return;
      }
      await loadClients();
      setFeedback('Cliente restaurado.');
    } catch {
      setActionError('Não foi possível restaurar o cliente. Tente novamente.');
    } finally {
      setIsSaving(false);
    }
  };

  function closeClientForm() {
    if (!isSaving && (!formDirty || window.confirm('Descartar as alterações ainda não salvas?'))) setIsModalOpen(false);
  }

  const handleSaveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isCnpjSearching || !canWrite) return;
    setFormError('');
    setFeedback('');

    setFormChecked(true);
    if (Object.values(fieldErrors).some(Boolean)) return;

    if (isDatabaseMode) {
      setIsSaving(true);
      try {
        const payload = {
          name: nome,
          companyName: empresa,
          cnpj: cnpj,
          phone: telefone,
          email: email,
          responsibleUser: responsavel,
          commercialStatus: status,
          notes: observacoes
        };

        if (editingClient) {
          const res = await updateClient(editingClient.id, payload, expectedOrg);
          if (!res.success) {
            setFormError(res.error || 'Não foi possível atualizar o cliente.');
            return;
          }
        } else {
          const res = await createClient(payload, expectedOrg, intent.key());
          if (!res.success) {
            setFormError(res.error || 'Não foi possível cadastrar o cliente.');
            return;
          }
        }

        await loadClients();
        setIsModalOpen(false);
        setFeedback(editingClient ? 'Alterações salvas.' : 'Cliente cadastrado.');
      } catch {
        setFormError('Não foi possível salvar o cliente. Tente novamente.');
      } finally {
        setIsSaving(false);
      }
    } else {
      // Sandbox mode original logic (with fallback validations)
      if (!nome || !empresa || !cnpj || !email) {
        setFormError('Informe o nome, a empresa, o CNPJ e o e-mail.');
        return;
      }

      const result = sandboxStore.addClient({
        name: nome,
        companyName: empresa,
        cnpj: cnpj,
        phone: telefone,
        email: email,
        responsibleUser: responsavel,
        commercialStatus: status,
        notes: observacoes
      });

      if (!result) {
        setFormError('Você atingiu o limite de clientes do plano. Consulte as opções em Configurações.');
        return;
      }
      setIsModalOpen(false);
      setFeedback('Cliente cadastrado.');
    }
  };

  const teamOptions = isDatabaseMode
    ? (dbMembers.length > 0
        ? dbMembers.map(m => ({ value: m.name, label: m.name }))
        : [{ value: '', label: 'Nenhum usuário encontrado nesta empresa' }])
    : sandboxStore.teamMembers.map(m => ({ value: m.name, label: m.name }));
  const statusOptions = isDatabaseMode
    ? [
        { value: 'lead', label: 'Lead' },
        { value: 'onboarding', label: 'Onboarding' },
        { value: 'active', label: 'Ativo' },
        { value: 'inactive', label: 'Inativo' },
        { value: 'archived', label: 'Arquivado' }
      ]
    : [
        { value: 'lead', label: 'Lead' },
        { value: 'onboarding', label: 'Onboarding' },
        { value: 'active', label: 'Ativo' },
        { value: 'inactive', label: 'Inativo' }
      ];

  const statusFiltersList: ClientFilter[] = isDatabaseMode
    ? ['all', 'portfolio', 'lead', 'onboarding', 'active', 'inactive', 'archived']
    : ['all', 'portfolio', 'lead', 'onboarding', 'active', 'inactive'];

  return (
    <div className="space-y-section" aria-busy={isLoading}>
      <UIHeader
        variant="operational"
        title="Clientes"
        actions={
          <Button disabled={!canWrite} onClick={handleOpenCreateModal} className="gap-2">
            <Plus className="h-4 w-4" aria-hidden="true" /> Novo cliente
          </Button>
        }
      />
      {feedback && <p role="status" className="rounded-md border border-success/20 bg-success-subtle px-4 py-3 text-body-small text-success">{feedback}</p>}
      {actionError && <ErrorState compact description={actionError} />}

      {loadError && (
        <ErrorState
          compact
          description="A carteira não pôde ser atualizada. Os dados exibidos podem estar desatualizados."
          onRetry={loadClients}
        />
      )}

      <TableToolbar
        actions={isDatabaseMode && <SavedViews module="clients" initial={savedViews} initialDefault={defaultView} filters={{ search: searchTerm, status: statusFilter, person: 'all' }} onApply={filters => {
          setSearchTerm(filters.search); setStatusFilter(filters.status as ClientFilter);
        }} />}
        search={
          <SearchInput
            label="Buscar clientes"
            placeholder={isDatabaseMode ? 'Nome, e-mail ou documento' : 'Nome, e-mail ou CNPJ'}
            value={searchTerm}
            onChange={event => setSearchTerm(event.target.value)}
            onClear={() => setSearchTerm('')}
          />
        }
        resultSummary={
          <span aria-live="polite">
            <strong className="font-semibold tabular-nums text-foreground">{filteredClients.length}</strong>
            {filteredClients.length === 1 ? ' cliente encontrado' : ' clientes encontrados'}
          </span>
        }
        filters={
          <>
            <div role="group" aria-label="Status comercial" className="flex min-w-0 flex-wrap gap-1.5">
              {statusFiltersList.map((statusKey) => (
                <button
                  key={statusKey}
                  type="button"
                  aria-pressed={statusFilter === statusKey}
                  onClick={() => setStatusFilter(statusKey)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border px-2.5 text-label font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                    statusFilter === statusKey
                      ? 'border-primary/25 bg-primary-subtle text-primary'
                      : 'border-transparent text-foreground-secondary hover:border-border hover:bg-surface-subtle'
                  }`}
                >
                  {clientStatusLabels[statusKey]}
                  <span className="text-caption tabular-nums">{statusCounts[statusKey]}</span>
                </button>
              ))}
            </div>
            {hasActiveFilters && (
              <Button type="button" variant="ghost" size="sm" className="ml-auto shrink-0 gap-1.5 px-2" onClick={clearFilters}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Limpar filtros
              </Button>
            )}
          </>
        }
      />

      <section aria-labelledby="client-list-title" className="space-y-3">
        <h2 id="client-list-title" className="text-section-title font-semibold text-foreground">Carteira de clientes</h2>

        {filteredClients.length === 0 ? (
          <EmptyState
            title={hasActiveFilters
              ? 'Nenhum cliente para os filtros selecionados'
              : activeClients.length > 0 ? 'Nenhum cliente na carteira' : 'Nenhum cliente cadastrado'}
            description={hasActiveFilters
              ? 'Ajuste a busca ou limpe os filtros.'
              : activeClients.length > 0 ? 'Consulte o filtro Arquivados.' : undefined}
            actionLabel={hasActiveFilters ? 'Limpar filtros' : 'Cadastrar cliente'}
            onAction={hasActiveFilters ? clearFilters : canWrite ? handleOpenCreateModal : undefined}
            icon={<Building2 className="h-5 w-5" aria-hidden="true" />}
          />
        ) : (
          <>
            <div className="hidden lg:block">
              <Table variant="operational" className="table-fixed" regionLabel="Tabela de clientes">
                <TableHeader>
                  <TableRow>
                    <TableHead>Cliente</TableHead>
                    <TableHead className="hidden xl:table-cell">Contato</TableHead>
                    <TableHead className="hidden 2xl:table-cell">{isDatabaseMode ? 'Documento' : 'CNPJ'}</TableHead>
                    <TableHead className="hidden xl:table-cell">Responsável</TableHead>
                    <TableHead className="w-28">Status</TableHead>
                    <TableHead className="w-32 text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredClients.map((client) => (
                    <TableRow key={client.id}>
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-3">
                          <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface-subtle text-label font-semibold text-foreground-secondary">
                            {getClientInitials(client.companyName)}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-foreground" title={client.companyName}>{client.companyName}</div>
                            <ClientSignals value={signals[client.id]} />
                            <div className="mt-0.5 truncate text-caption font-normal text-foreground-muted" title={client.email}>{client.email || 'E-mail não informado'}</div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden xl:table-cell">
                        <div className="truncate font-medium text-foreground-secondary" title={client.name}>{client.name}</div>
                        <div className="mt-0.5 text-caption font-normal text-foreground-muted">{client.phone || 'Telefone não informado'}</div>
                      </TableCell>
                      <TableCell className="hidden font-mono text-caption font-normal text-foreground-muted 2xl:table-cell">
                        {client.cnpj || 'Não informado'}
                      </TableCell>
                      <TableCell className="hidden truncate text-body-small font-medium text-foreground-secondary xl:table-cell" title={client.responsibleUser}>
                        {client.responsibleUser || 'Não atribuído'}
                      </TableCell>
                      <TableCell>
                        <StatusBadge type="client" status={client.commercialStatus} />
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            href={`/clientes/${client.id}`}
                            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-label font-semibold text-foreground-secondary transition-colors hover:bg-surface-subtle hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35"
                          >
                            Abrir <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                          {isDatabaseMode && canWrite && (
                            <Dropdown
                              label={`Ações de ${client.companyName}`}
                              items={[
                                {
                                  label: 'Editar cliente',
                                  icon: <Edit3 className="h-4 w-4" aria-hidden="true" />,
                                  onClick: () => handleOpenEditModal(client),
                                },
                                client.commercialStatus === 'archived'
                                  ? {
                                      label: 'Restaurar cliente',
                                      icon: <RotateCcw className="h-4 w-4" aria-hidden="true" />,
                                      onClick: () => handleRestoreClient(client.id),
                                    }
                                  : {
                                      label: 'Arquivar cliente',
                                      icon: <Archive className="h-4 w-4" aria-hidden="true" />,
                                      onClick: () => { setFormError(''); setArchivingClient(client); },
                                      variant: 'danger' as const,
                                    },
                              ]}
                            />
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <div className="nv-client-mobile-list overflow-hidden rounded-lg border border-border bg-surface shadow-subtle lg:hidden">
              <ul className="divide-y divide-border" aria-label="Clientes encontrados">
                {filteredClients.map((client) => (
                  <li key={client.id} className="nv-data-list-row px-4 py-4 sm:px-5">
                    <div className="flex items-start gap-3">
                      <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface-subtle text-label font-semibold text-foreground-secondary">
                        {getClientInitials(client.companyName)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="truncate text-body-small font-semibold text-foreground">{client.companyName}</h3>
                            <ClientSignals value={signals[client.id]} />
                            <p className="mt-0.5 truncate text-caption text-foreground-muted">{client.name}</p>
                          </div>
                          <StatusBadge type="client" status={client.commercialStatus} />
                        </div>

                        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-caption">
                          <div className="flex min-w-0 items-center gap-2">
                            <Mail className="h-3.5 w-3.5 shrink-0 text-foreground-muted" aria-hidden="true" />
                            <dt className="sr-only">E-mail</dt>
                            <dd className="truncate text-foreground-secondary">{client.email || 'E-mail não informado'}</dd>
                          </div>
                          <div className="flex min-w-0 items-center gap-2">
                            <Phone className="h-3.5 w-3.5 shrink-0 text-foreground-muted" aria-hidden="true" />
                            <dt className="sr-only">Telefone</dt>
                            <dd className="truncate text-foreground-secondary">{client.phone || 'Telefone não informado'}</dd>
                          </div>
                          <div className="min-w-0">
                            <dt className="text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-foreground-muted">Responsável</dt>
                            <dd className="mt-0.5 truncate text-foreground-secondary">{client.responsibleUser || 'Não atribuído'}</dd>
                          </div>
                          <div className="min-w-0">
                            <dt className="text-[0.625rem] font-semibold uppercase tracking-[0.1em] text-foreground-muted">{isDatabaseMode ? 'Documento' : 'CNPJ'}</dt>
                            <dd className="mt-0.5 truncate font-mono text-foreground-secondary">{client.cnpj || 'Não informado'}</dd>
                          </div>
                        </dl>

                        <div className="mt-2 flex items-center justify-between gap-1">
                          <Link
                            href={`/clientes/${client.id}`}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-label font-semibold text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                          >
                            Abrir cliente <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                          {isDatabaseMode && canWrite && (
                            <Dropdown
                              label={`Ações de ${client.companyName}`}
                              items={[
                                {
                                  label: 'Editar cliente',
                                  icon: <Edit3 className="h-4 w-4" aria-hidden="true" />,
                                  onClick: () => handleOpenEditModal(client),
                                },
                                client.commercialStatus === 'archived'
                                  ? {
                                      label: 'Restaurar cliente',
                                      icon: <RotateCcw className="h-4 w-4" aria-hidden="true" />,
                                      onClick: () => handleRestoreClient(client.id),
                                    }
                                  : {
                                      label: 'Arquivar cliente',
                                      icon: <Archive className="h-4 w-4" aria-hidden="true" />,
                                      onClick: () => { setFormError(''); setArchivingClient(client); },
                                      variant: 'danger' as const,
                                    },
                              ]}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </section>

      {/* Register/Edit Client Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={closeClientForm}
        title={editingClient ? 'Editar cliente' : 'Novo cliente'}
        size="lg"
        footer={<>
          {formError && <p role="alert" className="w-full self-center text-sm text-danger sm:mr-auto sm:w-auto">{formError}</p>}
          <Button type="button" variant="outline" disabled={isSaving} onClick={closeClientForm}>Cancelar</Button>
          <Button form="client-editor" disabled={!canWrite || isCnpjSearching} isLoading={isSaving} type="submit">
            {isSaving ? 'Salvando…' : editingClient ? 'Salvar alterações' : 'Cadastrar cliente'}
          </Button>
        </>}
      >
        <form id="client-editor" onChange={() => setFormDirty(true)} onSubmit={handleSaveClient} noValidate className="space-y-4 pt-2" aria-busy={isSaving}>
          {(!isDatabaseMode && !sandboxStore.checkLimit('clients')) && (
            <div className="p-3 bg-danger/10 border border-danger/20 text-danger text-xs font-semibold rounded-lg">
              Aviso: O limite de clientes do seu plano foi atingido. Faça o upgrade nas Configurações para continuar.
            </div>
          )}
          {isDatabaseMode ? <CnpjDocumentField value={cnpj} onChange={setCnpj} onAutofill={applyCnpjData}
            onLoadingChange={setIsCnpjSearching} autoLookup={!editingClient} disabled={isSaving || !canWrite} /> : <>
          {/* CNPJ / Document Field with autofill button */}
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-40 flex-1">
              <Input
                label={isDatabaseMode ? "Documento (Opcional)" : "CNPJ da Empresa"}
                type="text"
                placeholder={isDatabaseMode ? "CPF ou CNPJ" : "00.000.000/0000-00"}
                value={cnpj}
                onChange={(e) => setCnpj(e.target.value)}
                required={!isDatabaseMode}
              />
            </div>
            {!isDatabaseMode && <div>
              <Button
                type="button"
                variant="secondary"
                className="w-full flex items-center justify-center gap-1.5 h-10 border border-border"
                onClick={handleCnpjSearch}
              >
                <SearchCode className="h-4 w-4 text-primary" aria-hidden="true" /> Consultar base de teste
              </Button>
            </div>}
          </div>

          {cnpjSearchMessage && (
            <p role="status" className={`text-xs font-semibold ${cnpjSearchMessage.success ? 'text-success' : 'text-danger'}`}>
              {cnpjSearchMessage.text}
            </p>
          )}

          </>}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Razão Social / Nome da Empresa"
              type="text"
              placeholder="Razão Social Ltda"
              value={empresa}
              onChange={(e) => setEmpresa(e.target.value)}
              error={formChecked ? fieldErrors.company : undefined}
              required
            />
            <Input
              label="Nome do Contato Principal"
              type="text"
              placeholder="Nome do contato comercial"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              error={formChecked ? fieldErrors.contact : undefined}
              required
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label={isDatabaseMode ? "E-mail de Contato (Opcional)" : "E-mail de Contato"}
              type="email"
              placeholder="contato@empresa.com.br"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              error={formChecked ? fieldErrors.email : undefined}
              required={!isDatabaseMode}
            />
            <Input
              label="Telefone / WhatsApp"
              type="text"
              placeholder="(00) 90000-0000"
              value={telefone}
              onChange={(e) => setTelefone(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Responsável Interno"
              options={teamOptions}
              value={responsavel}
              onChange={(e) => setResponsavel(e.target.value)}
            />
            <Select
              label="Status Comercial"
              options={statusOptions}
              value={status}
              onChange={(e) => setStatus(e.target.value as ClientStatus)}
            />
          </div>

          <Textarea
            label="Observações Cadastrais / Endereço Completo"
            placeholder="Informações adicionais..."
            value={observacoes}
            onChange={(e) => setObservacoes(e.target.value)}
            rows={4}
          />


        </form>
      </Modal>

      <Modal
        isOpen={Boolean(archivingClient)}
        onClose={() => { if (!isSaving) setArchivingClient(null); }}
        title="Arquivar cliente"
        description={`${archivingClient?.companyName} sairá da carteira e poderá ser restaurado pelo filtro Arquivados.`}
        size="sm"
      >
        {formError && <p role="alert" className="mb-4 rounded-md bg-danger-subtle px-3 py-2 text-body-small text-danger">{formError}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={isSaving} onClick={() => setArchivingClient(null)}>Cancelar</Button>
          <Button variant="danger" disabled={!canWrite} isLoading={isSaving} onClick={handleArchiveClient}>
            {isSaving ? 'Arquivando…' : 'Arquivar cliente'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
