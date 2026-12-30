'use client';

import { useUnsaved } from '../../../../hooks/useUnsaved';

import { useRef, useState, type FormEvent } from 'react';
import Button from '../../../../components/ui/button';
import DatePicker from '../../../../components/ui/date-picker';
import Input from '../../../../components/ui/input';
import Select, { type SelectOption } from '../../../../components/ui/select';
import Textarea from '../../../../components/ui/textarea';
import { useMounted } from '../../../../hooks/useMounted';
import { notify } from '../../../../lib/notifications';
import { formatDateBR } from '../../../../lib/date';
import { contactChannels, leadStages, openLeadStages, type LeadChange, type LeadUpdate } from '../../../../lib/lead-follow-up';
import { changeCapturedLead } from '../actions';

type Initial = Omit<LeadUpdate, 'version' | 'requestId'>;
const section = 'min-w-0 space-y-4 rounded-lg border border-border bg-surface p-4 sm:p-5';

export default function LeadEditor({ workspaceId, leadId, version, canWrite, initial, assignedName, members }: {
  workspaceId: string; leadId: string; version: number; canWrite: boolean; initial: Initial; assignedName: string; members: SelectOption[];
}) {
  const mounted = useMounted();
  const [values, setValues] = useState(initial);
  const [channel, setChannel] = useState('whatsapp');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<LeadChange['kind'] | null>(null);
  const [error, setError] = useState<{ kind: LeadChange['kind']; text: string } | null>(null);
  const [checkedContact, setCheckedContact] = useState(false);
  const [checkedUpdate, setCheckedUpdate] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  const locked = useRef(false);
  const closed = !openLeadStages.includes(values.status);
  const incomplete = !closed && (!!values.nextAction.trim() !== !!values.nextActionDate);
  const unavailableId = values.assignedUserId && !members.some(member => member.value === values.assignedUserId);
  const disabled = !mounted || !!busy;

  useUnsaved(!!note.trim() || JSON.stringify(values) !== JSON.stringify(initial));
  function edit(value: Partial<Initial>) { setValues(previous => ({ ...previous, ...value })); }

  async function run(change: LeadChange) {
    if (locked.current) return;
    locked.current = true; setBusy(change.kind); setError(null);
    const shape = JSON.stringify(change);
    if (request.current?.key !== shape) request.current = { key: shape, id: window.crypto.randomUUID() };
    try {
      const result = await changeCapturedLead(workspaceId, leadId, { ...change, input: { ...change.input, requestId: request.current.id } } as LeadChange);
      if (!result.ok) { setError({ kind: change.kind, text: result.error }); return; }
      if (change.kind === 'contact') setNote('');
      request.current = null;
      notify.success(change.kind === 'contact' ? 'Contato registrado.' : 'Atendimento atualizado.');
    } catch { setError({ kind: change.kind, text: 'A conexão foi interrompida. Tente novamente.' }); }
    finally { locked.current = false; setBusy(null); }
  }

  function allowDiscard(other: boolean) {
    return !other || window.confirm('Salvar e descartar as alterações ainda não enviadas no outro formulário?');
  }

  function update(event: FormEvent) {
    event.preventDefault(); setCheckedUpdate(true); setError(null);
    if (!incomplete && !unavailableId && allowDiscard(!!note.trim())) void run({ kind: 'update', input: { ...values, requestId: '', version } });
  }

  function contact(event: FormEvent) {
    event.preventDefault(); setCheckedContact(true); setError(null);
    if (note.trim() && allowDiscard(JSON.stringify(values) !== JSON.stringify(initial))) void run({ kind: 'contact', input: { version, requestId: '', channel, detail: note } });
  }

  if (!canWrite) return <section className={section}>
    <h2 className="text-section-title font-semibold">Atendimento</h2>
    <dl className="grid gap-3 text-sm sm:grid-cols-2">
      <div><dt className="text-caption text-foreground-muted">Etapa</dt><dd>{leadStages[initial.status as keyof typeof leadStages]}</dd></div>
      <div><dt className="text-caption text-foreground-muted">Responsável</dt><dd className="break-words">{assignedName || 'Sem responsável'}</dd></div>
      <div className="sm:col-span-2"><dt className="text-caption text-foreground-muted">Próxima ação</dt><dd className="break-words">{initial.nextActionDate ? `${formatDateBR(initial.nextActionDate)} · ${initial.nextAction}` : 'Sem retorno marcado'}</dd></div>
    </dl>
  </section>;

  return <>
    <form className={section} onSubmit={update} noValidate aria-busy={busy === 'update'}>
      <h2 className="text-section-title font-semibold">Atendimento</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Etapa" value={values.status} onChange={event => edit({ status: event.target.value })} disabled={disabled}
          options={Object.entries(leadStages).map(([value, label]) => ({ value, label }))} />
        <Select label="Responsável" value={values.assignedUserId} disabled={disabled} placeholder="Sem responsável"
          options={unavailableId ? [...members, { value: values.assignedUserId, label: 'Responsável indisponível' }] : members}
          error={unavailableId ? 'Escolha outro responsável ou deixe sem responsável.' : undefined}
          onChange={event => edit({ assignedUserId: event.target.value })} />
      </div>
      {!closed ? <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr]">
        <Input label="Próxima ação" value={values.nextAction} disabled={disabled} maxLength={240} placeholder="Ex.: retornar com a proposta"
          onChange={event => edit({ nextAction: event.target.value })} error={checkedUpdate && incomplete && !values.nextAction.trim() ? 'Descreva a ação do retorno.' : undefined} />
        <DatePicker label="Data do retorno" value={values.nextActionDate} disabled={disabled} onChange={event => edit({ nextActionDate: event.target.value })}
          error={checkedUpdate && incomplete && !values.nextActionDate ? 'Informe a data do retorno.' : undefined} />
      </div> : <p className="text-caption text-foreground-muted">Leads ganhos ou perdidos deixam a fila de retornos.</p>}
      {error?.kind === 'update' && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error.text}</p>}
      <Button type="submit" disabled={disabled} isLoading={busy === 'update'}>Salvar atendimento</Button>
    </form>

    <form className={section} onSubmit={contact} noValidate aria-busy={busy === 'contact'}>
      <h2 className="text-section-title font-semibold">Registrar contato</h2>
      <Select label="Canal" value={channel} disabled={disabled} onChange={event => setChannel(event.target.value)}
        options={Object.entries(contactChannels).map(([value, label]) => ({ value, label }))} />
      <Textarea label="Resumo do contato" value={note} disabled={disabled} maxLength={2000} placeholder="Ex.: cliente pediu retorno na quinta-feira."
        onChange={event => setNote(event.target.value)} error={checkedContact && !note.trim() ? 'Descreva o contato para registrá-lo.' : undefined} required />
      <p className="text-caption text-foreground-muted">Registra na linha do tempo um contato já feito.</p>
      {error?.kind === 'contact' && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error.text}</p>}
      <Button type="submit" variant="outline" disabled={disabled} isLoading={busy === 'contact'}>Registrar contato</Button>
    </form>
  </>;
}
