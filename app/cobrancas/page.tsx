'use client';

import React, { useState } from 'react';
import { CreditCard, ExternalLink } from 'lucide-react';
import { useTenantStore } from '../../lib/store';
import { formatDateBR } from '../../lib/date';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { useMounted } from '../../hooks/useMounted';
import PageHeader from '../../components/ui/page-header';
import Button from '../../components/ui/button';
import Table, { TableHeader, TableBody, TableRow, TableHead, TableCell } from '../../components/ui/table';
import StatusBadge from '../../components/ui/status-badge';
import EmptyState from '../../components/ui/empty-state';
import PageLoadingSkeleton from '../../components/ui/page-loading-skeleton';
import SearchInput from '../../components/ui/search-input';
import TableToolbar from '../../components/ui/table-toolbar';
import { SetupProgressModal, SetupIndicator } from '../../components/ui/setup-progress-modal';
import type { Charge } from '../../types';

const filters = [
  { value: 'all', label: 'Todas' },
  { value: 'pending', label: 'Aguardando pagamento' },
  { value: 'paid', label: 'Pagas' },
  { value: 'overdue', label: 'Vencidas' },
] as const;
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const paymentDate = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const paymentMethods: Record<Charge['paymentMethod'], string> = {
  pix: 'Pix',
  credit_card: 'Cartão de crédito',
  boleto: 'Boleto',
};

function ChargeActions({ charge, onConfirm }: { charge: Charge; onConfirm: (id: string) => void }) {
  if (!charge.paymentUrl && charge.status !== 'pending') return null;

  return (
    <div className="flex flex-wrap items-center gap-2 lg:justify-end">
      {charge.paymentUrl && (
        <a href={charge.paymentUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-border-strong px-3 text-label font-semibold text-foreground-secondary transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          Fatura Asaas <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      )}
      {charge.status === 'pending' && (
        <Button variant="secondary" size="sm" onClick={() => onConfirm(charge.id)}>
          Compensar pagamento
        </Button>
      )}
    </div>
  );
}

export default function CobrancasPage() {
  const mounted = useMounted();
  const { charges, confirmPaymentFlow } = useTenantStore();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<(typeof filters)[number]['value']>('all');

  if (isDatabaseDataMode) {
    return (
      <div className="space-y-section">
        <PageHeader variant="operational" title="Cobranças" />
        <EmptyState title="Cobranças indisponíveis" description="Ainda não há uma fonte de cobranças conectada neste ambiente." />
      </div>
    );
  }
  if (!mounted) return <PageLoadingSkeleton variant="table" />;

  const search = searchTerm.trim().toLocaleLowerCase('pt-BR');
  const hasFilters = Boolean(search) || statusFilter !== 'all';
  const clearFilters = () => {
    setSearchTerm('');
    setStatusFilter('all');
  };
  const filteredCharges = charges.filter(charge => (
    (statusFilter === 'all' || charge.status === statusFilter)
    && [charge.companyName, charge.clientName, charge.paymentMethod, paymentMethods[charge.paymentMethod], charge.id].some(value => value.toLocaleLowerCase('pt-BR').includes(search))
  ));

  return (
    <div className="space-y-section">
      <PageHeader variant="operational" title="Cobranças" description="Faturas Asaas · Sandbox" />

      <TableToolbar
        search={<SearchInput label="Buscar cobranças" placeholder="Cliente, método ou referência" value={searchTerm} onChange={event => setSearchTerm(event.target.value)} onClear={() => setSearchTerm('')} />}
        resultSummary={<span aria-live="polite" className="tabular-nums">{filteredCharges.length} {filteredCharges.length === 1 ? 'cobrança encontrada' : 'cobranças encontradas'}</span>}
        actions={hasFilters && <Button variant="ghost" size="sm" onClick={clearFilters}>Limpar filtros</Button>}
        filters={
          <div role="group" aria-label="Status da cobrança" className="flex flex-wrap gap-1.5">
            {filters.map(({ value, label }) => (
              <button key={value} type="button" aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}
                className={`min-h-9 rounded-md border px-2.5 text-label font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${statusFilter === value ? 'border-primary/25 bg-primary-subtle text-primary' : 'border-transparent text-foreground-secondary hover:bg-surface-subtle'}`}>
                {label}
              </button>
            ))}
          </div>
        }
      />

      {filteredCharges.length === 0 ? (
        <EmptyState
          title={hasFilters ? 'Nenhuma cobrança para os filtros selecionados' : 'Nenhuma cobrança emitida'}
          description={hasFilters ? undefined : 'As faturas aparecem após a emissão pelo faturamento de contratos ativos.'}
          actionLabel={hasFilters ? 'Limpar filtros' : undefined}
          onAction={hasFilters ? clearFilters : undefined}
          icon={<CreditCard className="size-5" />}
        />
      ) : (
        <>
          <div className="hidden lg:block">
            <Table variant="operational" regionLabel="Tabela de cobranças">
              <TableHeader>
                <TableRow>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Valor</TableHead>
                  <TableHead>Vencimento</TableHead>
                  <TableHead>Método</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Compensação</TableHead>
                  <TableHead className="text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredCharges.map(charge => (
                  <TableRow key={charge.id}>
                    <TableCell>
                      <div className="font-semibold">{charge.companyName}</div>
                      <div className="mt-0.5 break-all font-mono text-caption text-foreground-muted">{charge.id}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-semibold tabular-nums">{currency.format(charge.value)}</TableCell>
                    <TableCell className={`tabular-nums ${charge.status === 'overdue' ? 'text-danger' : ''}`}>{formatDateBR(charge.dueDate)}</TableCell>
                    <TableCell>{paymentMethods[charge.paymentMethod]}</TableCell>
                    <TableCell><StatusBadge type="charge" status={charge.status} /></TableCell>
                    <TableCell className="text-foreground-muted">{charge.paidAt ? paymentDate.format(new Date(charge.paidAt)) : 'Aguardando'}</TableCell>
                    <TableCell><ChargeActions charge={charge} onConfirm={confirmPaymentFlow} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul aria-label="Cobranças encontradas" className="divide-y divide-border rounded-lg border border-border bg-surface lg:hidden">
            {filteredCharges.map(charge => (
              <li key={charge.id} className="space-y-3 p-card">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="break-words text-sm font-semibold">{charge.companyName}</h2>
                    <p className="mt-0.5 break-all font-mono text-caption text-foreground-muted">{charge.id}</p>
                  </div>
                  <StatusBadge type="charge" status={charge.status} />
                </div>
                <dl className="grid grid-cols-2 gap-2 text-body-small">
                  <div>
                    <dt className="text-caption text-foreground-muted">Valor</dt>
                    <dd className="font-semibold tabular-nums">{currency.format(charge.value)}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-foreground-muted">Vencimento</dt>
                    <dd className={`font-semibold tabular-nums ${charge.status === 'overdue' ? 'text-danger' : ''}`}>{formatDateBR(charge.dueDate)}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-foreground-muted">Método</dt>
                    <dd>{paymentMethods[charge.paymentMethod]}</dd>
                  </div>
                  <div>
                    <dt className="text-caption text-foreground-muted">Compensação</dt>
                    <dd>{charge.paidAt ? paymentDate.format(new Date(charge.paidAt)) : 'Aguardando'}</dd>
                  </div>
                </dl>
                <ChargeActions charge={charge} onConfirm={confirmPaymentFlow} />
              </li>
            ))}
          </ul>
        </>
      )}
      <SetupProgressModal />
      <SetupIndicator />
    </div>
  );
}
