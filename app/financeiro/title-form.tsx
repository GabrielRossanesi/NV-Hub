'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import Button from '../../components/ui/button';
import DatePicker from '../../components/ui/date-picker';
import Input from '../../components/ui/input';
import Select, { type SelectOption } from '../../components/ui/select';
import Textarea from '../../components/ui/textarea';
import { formatDateBR } from '../../lib/date';
import { financeCents, financeDate, financeKinds, financeMoney, maxSeriesCount, monthlyTitles } from '../../lib/tenant-finance';
import { taskDay } from '../../lib/task-template-plan';
import { useMounted } from '../../hooks/useMounted';
import { notify } from '../../lib/notifications';
import { saveFinancialTitle } from './actions';

export type TitleFormValue = { kind: string; title: string; category: string; counterparty: string; clientId: string; amount: string; due: string; notes: string };
const financeSecondary = 'nv-button inline-flex h-10 items-center justify-center rounded-md border border-border px-4 text-sm font-semibold hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-primary';
type SeriesMode = 'single' | 'split' | 'repeat';

export default function TitleForm({ workspaceId, clients, today, initial, entry }: {
  workspaceId: string; clients: SelectOption[]; today: string; initial?: TitleFormValue; entry?: { id: string; version: number };
}) {
  const router = useRouter();
  const mounted = useMounted();
  const [values, setValues] = useState<TitleFormValue>(initial ?? { kind: 'receivable', title: '', category: '', counterparty: '', clientId: '', amount: '', due: today, notes: '' });
  const [seriesMode, setSeriesMode] = useState<SeriesMode>('single');
  const [count, setCount] = useState('2');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef<{ shape: string; id: string } | null>(null);
  const locked = useRef(false);
  const disabled = !mounted || busy;
  const edit = (change: Partial<TitleFormValue>) => setValues(previous => ({ ...previous, ...change }));
  const errors = { title: values.title.trim() ? '' : 'Informe a descrição do lançamento.', category: values.category.trim() ? '' : 'Informe uma categoria.', amount: '', due: '', count: '' };
  let cents = 0;
  let start: Date | null = null;
  let preview: ReturnType<typeof monthlyTitles> = [];
  try { cents = financeCents(values.amount); } catch (error) { errors.amount = (error as Error).message; }
  try { start = financeDate(values.due); } catch { errors.due = 'Informe uma data de vencimento válida.'; }
  if (seriesMode !== 'single') {
    if (!/^\d{1,2}$/.test(count) || Number(count) < 2 || Number(count) > maxSeriesCount) errors.count = `Informe de 2 a ${maxSeriesCount} lançamentos.`;
    else if (cents && start) {
      try { preview = monthlyTitles(cents, start, Number(count), seriesMode); }
      catch (error) { errors.count = (error as Error).message; }
    }
  }
  const error = (field: keyof typeof errors) => checked ? errors[field] || undefined : undefined;
  const previousClient = values.clientId && !clients.some(client => client.value === values.clientId);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked.current || disabled) return;
    setChecked(true); setMessage('');
    if (Object.values(errors).some(Boolean)) return;
    const input = { ...values, ...entry, seriesMode, count: seriesMode === 'single' ? 1 : Number(count) };
    const shape = JSON.stringify(input);
    if (request.current?.shape !== shape) request.current = { shape, id: window.crypto.randomUUID() };
    locked.current = true; setBusy(true);
    try {
      const result = await saveFinancialTitle(workspaceId, { ...input, requestId: request.current.id });
      if (!result.ok) { setMessage(result.error); return; }
      notify.success(entry ? 'Lançamento atualizado.' : result.data.count > 1 ? `${result.data.count} lançamentos criados.` : 'Lançamento criado.');
      router.replace(`/financeiro/${result.data.id}`);
    } catch { setMessage('A conexão foi interrompida. Tente salvar novamente.'); }
    finally { locked.current = false; setBusy(false); }
  }
  return <form onSubmit={submit} noValidate className="space-y-4 rounded-lg border border-border bg-surface p-4 sm:p-6">
    <div className="grid gap-4 sm:grid-cols-2">
      <Select label="Tipo" value={values.kind} onChange={event => edit({ kind: event.target.value })} disabled={disabled}
        options={Object.entries(financeKinds).map(([value, label]) => ({ value, label }))} />
      <Input label="Categoria" value={values.category} onChange={event => edit({ category: event.target.value })} disabled={disabled} required maxLength={80} placeholder="Ex.: Serviços, fornecedores, impostos" error={error('category')} />
      <div className="sm:col-span-2"><Input label="Descrição" value={values.title} onChange={event => edit({ title: event.target.value })} disabled={disabled} required maxLength={160} error={error('title')} /></div>
      <Input label={seriesMode === 'split' ? 'Valor total (R$)' : seriesMode === 'repeat' ? 'Valor mensal (R$)' : 'Valor (R$)'} inputMode="decimal" value={values.amount} onChange={event => edit({ amount: event.target.value })} disabled={disabled} required maxLength={16} placeholder="0,00" error={error('amount')} />
      <DatePicker label={seriesMode === 'single' ? 'Vencimento' : 'Primeiro vencimento'} value={values.due} onChange={event => edit({ due: event.target.value })} disabled={disabled} required error={error('due')} />
      <Input label="Cliente ou fornecedor (opcional)" value={values.counterparty} onChange={event => edit({ counterparty: event.target.value })} disabled={disabled} maxLength={160} />
      {(clients.length > 0 || !!previousClient) && <Select label="Vincular ao cadastro de cliente" value={values.clientId} placeholder="Sem vínculo"
        options={previousClient ? [...clients, { value: values.clientId, label: 'Vínculo anterior' }] : clients} disabled={disabled}
        onChange={event => {
          const clientId = event.target.value;
          edit({ clientId, counterparty: values.counterparty || clients.find(client => client.value === clientId)?.label || '' });
        }} />}
    </div>
    {!entry && <div className="space-y-3 rounded-lg border border-border bg-surface-subtle p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Como lançar" value={seriesMode} onChange={event => setSeriesMode(event.target.value as SeriesMode)} disabled={disabled}
          options={[{ value: 'single', label: 'Lançamento único' }, { value: 'split', label: 'Parcelar o valor total' }, { value: 'repeat', label: 'Repetir o valor mensal' }]} />
        {seriesMode !== 'single' && <Input label="Quantidade de meses" type="number" min={2} max={maxSeriesCount} value={count} onChange={event => setCount(event.target.value)} error={error('count')} disabled={disabled} />}
      </div>
      {preview.length > 0 && <details className="text-sm">
        <summary className="cursor-pointer font-semibold">Conferir os {preview.length} vencimentos</summary>
        <ol className="mt-2 space-y-1.5 pl-1 text-foreground-muted">{preview.map((row, index) => <li key={taskDay(row.dueDate)}>{index + 1}. {formatDateBR(taskDay(row.dueDate))} · {financeMoney(row.amountCents)}</li>)}</ol>
      </details>}
    </div>}
    <Textarea label="Observações (opcional)" value={values.notes} onChange={event => edit({ notes: event.target.value })} disabled={disabled} maxLength={2000} />
    {message && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{message}</p>}
    <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
      <Link href={entry ? `/financeiro/${entry.id}` : '/financeiro'} className={financeSecondary}>Cancelar</Link>
      <Button disabled={disabled} isLoading={busy} type="submit">{entry ? 'Salvar alterações' : 'Criar lançamento'}</Button>
    </div>
  </form>;
}
