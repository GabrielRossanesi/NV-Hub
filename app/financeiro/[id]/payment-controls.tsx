'use client';

import { useRef, useState, type FormEvent } from 'react';
import Button from '../../../components/ui/button';
import DatePicker from '../../../components/ui/date-picker';
import Input from '../../../components/ui/input';
import Modal from '../../../components/ui/modal';
import Select from '../../../components/ui/select';
import Textarea from '../../../components/ui/textarea';
import { useMounted } from '../../../hooks/useMounted';
import { notify } from '../../../lib/notifications';
import { financeAmount, financeCents, financeDate, financeMethods, financeMoney } from '../../../lib/tenant-finance';
import { cancelFinancialTitle, reverseFinancialSettlement, settleFinancialTitle } from '../actions';

type Mode = { kind: 'settle' } | { kind: 'cancel' } | { kind: 'reverse'; id: string; amountCents: number };
export default function PaymentControls({ workspaceId, titleId, version, today, remaining, canCancel, reversal }: {
  workspaceId: string; titleId: string; version: number; today: string; remaining: number; canCancel?: boolean; reversal?: { id: string; amountCents: number };
}) {
  const mounted = useMounted();
  const [dialog, setDialog] = useState<Mode | null>(null);
  const [amount, setAmount] = useState(financeAmount(remaining));
  const [date, setDate] = useState(today);
  const [method, setMethod] = useState('pix');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<{ shape: string; id: string } | null>(null);
  const locked = useRef(false);
  let amountError = '', dateError = '';
  try { if (financeCents(amount) > remaining) amountError = 'O valor supera o saldo em aberto.'; }
  catch (problem) { amountError = (problem as Error).message; }
  try { if (financeDate(date) > financeDate(today)) dateError = 'A data da baixa deve ser hoje ou anterior.'; }
  catch { dateError = 'Informe uma data válida.'; }
  const noteError = checked && dialog?.kind !== 'settle' && !note.trim() ? 'Informe o motivo para confirmar.' : undefined;

  function open(mode: Mode) {
    setChecked(false); setError(''); setNote(''); setAmount(financeAmount(remaining)); setDate(today); setMethod('pix');
    request.current = null;
    setDialog(mode);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!dialog || locked.current) return;
    setChecked(true); setError('');
    if (dialog.kind === 'settle' ? amountError || dateError : !note.trim()) return;
    const shape = JSON.stringify([amount, date, method, note, version]);
    if (request.current?.shape !== shape) request.current = { shape, id: window.crypto.randomUUID() };
    locked.current = true; setBusy(true);
    try {
      const result = dialog.kind === 'settle'
        ? await settleFinancialTitle(workspaceId, { id: titleId, version, requestId: request.current.id, amount, date, method, reference: note })
        : dialog.kind === 'reverse' ? await reverseFinancialSettlement(workspaceId, titleId, dialog.id, version, note)
          : await cancelFinancialTitle(workspaceId, titleId, version, note);
      if (!result.ok) { setError(result.error); return; }
      setDialog(null);
      notify.success(dialog.kind === 'settle' ? 'Baixa registrada.' : dialog.kind === 'reverse' ? 'Baixa estornada.' : 'Lançamento cancelado.');
    } catch { setError('A conexão foi interrompida. Tente novamente.'); }
    finally { locked.current = false; setBusy(false); }
  }

  const close = () => { if (!busy) setDialog(null); };
  const heading = dialog?.kind === 'settle' ? 'Registrar baixa' : dialog?.kind === 'reverse' ? 'Estornar baixa' : 'Cancelar lançamento';
  const description = dialog?.kind === 'settle' ? `Saldo em aberto de ${financeMoney(remaining)}. Você pode registrar uma baixa parcial.`
    : dialog?.kind === 'reverse' ? `A baixa de ${financeMoney(dialog.amountCents)} será desconsiderada no fluxo de caixa e o valor voltará ao saldo em aberto. O registro fica no histórico.`
      : 'O lançamento sai da previsão de caixa e permanece no histórico.';
  return <>
    {reversal ? <Button type="button" size="sm" variant="outline" disabled={!mounted} onClick={() => open({ kind: 'reverse', ...reversal })}>Estornar baixa</Button>
      : <div className="flex flex-wrap gap-2">
        {remaining > 0 && <Button type="button" disabled={!mounted} onClick={() => open({ kind: 'settle' })}>Registrar baixa</Button>}
        {canCancel && <Button type="button" variant="outline" disabled={!mounted} onClick={() => open({ kind: 'cancel' })}>Cancelar lançamento</Button>}
      </div>}
    {dialog && <Modal isOpen onClose={close} title={heading} description={description}>
      <form onSubmit={submit} noValidate className="space-y-4">
        {dialog.kind === 'settle' && <>
          <Input label="Valor da baixa (R$)" value={amount} onChange={event => setAmount(event.target.value)} inputMode="decimal" maxLength={16} error={checked ? amountError : undefined} disabled={busy} />
          <DatePicker label="Data efetiva" value={date} onChange={event => setDate(event.target.value)} max={today} error={checked ? dateError : undefined} disabled={busy} />
          <Select label="Meio de pagamento" value={method} onChange={event => setMethod(event.target.value)} disabled={busy}
            options={Object.entries(financeMethods).map(([value, label]) => ({ value, label }))} />
        </>}
        <Textarea label={dialog.kind === 'settle' ? 'Referência do comprovante (opcional)' : 'Motivo'} value={note} onChange={event => setNote(event.target.value)}
          maxLength={dialog.kind === 'settle' ? 200 : 400} error={noteError} disabled={busy} />
        {error && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="outline" onClick={close} disabled={busy}>Voltar</Button>
          <Button type="submit" variant={dialog.kind === 'settle' ? 'primary' : 'danger'} isLoading={busy}>{dialog.kind === 'settle' ? 'Salvar baixa' : 'Confirmar'}</Button>
        </div>
      </form>
    </Modal>}
  </>;
}
