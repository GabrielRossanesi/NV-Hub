'use client';

import { useUnsaved } from '../../hooks/useUnsaved';
import { choiceLabel } from '../../lib/choice-label';
import Textarea from '../ui/textarea';
import { useState, type FormEvent } from 'react';
import { ClipboardList } from 'lucide-react';
import Link from 'next/link';
import { generateClientOnboarding, getClientOnboardingModels } from '../../app/tarefas/modelos/actions';
import { civilDate } from '../../lib/civil-date';
import { addTaskDays, maxTaskOffset, priorities, taskDay } from '../../lib/task-template-plan';
import Button from '../ui/button';
import Input from '../ui/input';
import Modal from '../ui/modal';
import Select from '../ui/select';

type ModelsResult = Awaited<ReturnType<typeof getClientOnboardingModels>>;
type PreviewData = Extract<ModelsResult, { ok: true }>['data'];
const modelsHref = '/tarefas/modelos';

export default function ClientOnboarding({ organizationId, clientId, onGenerated, onViewTasks }: {
  organizationId: string;
  clientId: string;
  onGenerated: () => void;
  onViewTasks: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<'load' | 'generate' | null>(null);
  const [data, setData] = useState<PreviewData | null>(null);
  const [selected, setSelected] = useState('');
  const [date, setDate] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const model = data?.models.find(item => item.id === selected);
  const [changes, setChanges] = useState<Record<number, { description?: string; assignedUserId?: string; offset?: string }>>({});
  const dirty = !!data && (date !== data.today || Object.keys(changes).length > 0);
  useUnsaved(open && dirty);
  function discard() {
    if (pending || (dirty && !window.confirm('Descartar a personalização deste checklist?'))) return false;
    setChanges({});
    return true;
  }
  function close() { if (discard()) setOpen(false); }
  function edit(index: number, patch: typeof changes[number]) {
    setChanges(old => ({ ...old, [index]: { ...old[index], ...patch } }));
  }
  const preview = model?.steps.map((step, index) => {
    const item = changes[index];
    const offset = item?.offset ?? String(step.offset);
    const assignedUserId = item?.assignedUserId ?? step.assignedUserId;
    return { ...step, description: item?.description ?? step.description, assignedUserId, offset,
      unavailable: !!assignedUserId && !data?.members.some(m => m.id === assignedUserId) };
  }) ?? [];
  const unavailable = preview.some(step => step.unavailable);
  let reference: Date | undefined;
  if (date) {
    try { reference = civilDate(date); } catch { /* Allow partial date entry. */ }
  }

  async function load(fresh = false) {
    if (!fresh && !discard()) return;
    setPending('load');
    setError('');
    setOpen(true);
    if (fresh) { setData(null); setDate(''); setNotice(''); }
    try {
      const result = await getClientOnboardingModels(organizationId, clientId);
      if (!result.ok) { setError(result.error); return; }
      setData(result.data);
      setDate(value => value || result.data.today);
      setSelected(value => result.data.models.some(item => item.id === value && !item.generated) && !fresh
        ? value
        : result.data.models.find(item => !item.generated)?.id ?? '');
    } catch {
      setError('Não foi possível carregar os modelos. Tente novamente.');
    } finally { setPending(null); }
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !model || model.generated || !reference || unavailable) return;
    setPending('generate');
    setError('');
    try {
      const result = await generateClientOnboarding({
        workspaceId: organizationId, clientId, templateId: model.id, revision: model.revision, date: taskDay(reference),
        overrides: preview.map(({ description, assignedUserId, offset }) => ({ description, assignedUserId, offset: Number(offset) })),
      });
      if (!result.ok) { setError(result.error); return; }
      const { count, repeated } = result.data;
      setNotice(repeated ? 'Este checklist já foi gerado para o cliente.'
        : count === 1 ? '1 tarefa de onboarding criada.' : `${count} tarefas de onboarding criadas.`);
      setOpen(false);
      onGenerated();
    } catch {
      setError('A solicitação foi interrompida. Tente novamente.');
    } finally { setPending(null); }
  }

  return <div className="space-y-3 border-t border-border pt-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="text-sm font-semibold">Onboarding por serviço</h3>
        <p className="mt-1 text-sm text-foreground-muted">Revise o checklist antes de criar as tarefas deste cliente.</p>
      </div>
      <Button type="button" size="sm" variant="outline" onClick={() => void load(true)}>
        <ClipboardList className="mr-1.5 size-4" aria-hidden="true" /> Preparar onboarding
      </Button>
    </div>
    {notice && <p role="status" className="text-sm text-success">{notice} <button type="button" onClick={onViewTasks}
      className="cursor-pointer rounded-sm font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary">Ver tarefas</button></p>}
    <Modal isOpen={open} onClose={close} title="Preparar onboarding" size="xl"
      description="Os ajustes valem apenas para este cliente. O modelo será mantido.">
      <form className="space-y-4" onSubmit={generate}>
        {pending === 'load' && <p role="status" className="text-sm text-foreground-muted">Carregando modelos…</p>}
        {data && pending !== 'load' && <>
          {data.models.length > 0 ? <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Modelo de checklist" value={selected} placeholder="Selecione um modelo" disabled={!!pending}
              options={data.models.map(item => ({
                value: item.id, label: `${item.serviceName} · ${item.name}${item.generated ? ' (já gerado)' : ''}`,
              }))} onChange={event => { if (!discard()) return; setSelected(event.target.value); setError(''); }} />
            <Input label="Data de referência" type="date" value={date} disabled={!!pending || !model || model.generated} required
              onChange={event => setDate(event.target.value)} />
          </div> : !data.configured ? <p>Vincule um serviço ao cliente antes de preparar o onboarding.</p> : <p className="rounded-md border border-border bg-surface-subtle p-4 text-sm text-foreground-muted">
            Nenhum modelo foi vinculado aos serviços contratados. Crie ou vincule um em <Link href={modelsHref} className="font-medium text-primary underline underline-offset-2">Modelos e recorrências</Link>.
          </p>}
          {model?.generated && <p className="text-sm text-foreground-muted">Este checklist já foi gerado para o cliente. As tarefas estão na aba Tarefas.</p>}
          {model && !model.generated && reference && <section aria-label="Prévia das tarefas" className="overflow-hidden rounded-lg border border-border">
            <h3 className="border-b border-border bg-surface-subtle px-4 py-3 text-sm font-semibold">Prévia · {model.steps.length} {model.steps.length === 1 ? 'tarefa' : 'tarefas'}</h3>
            <ol className="divide-y divide-border">
              {preview.map((step, index) => {
                const due = step.offset && Number.isInteger(+step.offset) && +step.offset >= 0 && +step.offset <= maxTaskOffset
                  ? taskDay(addTaskDays(reference, +step.offset)) : '';
                return <li key={index} className="space-y-1 px-4 py-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                    <span className="min-w-0 break-words font-medium">{step.title}</span>
                    {due && <time dateTime={due} className="shrink-0 tabular-nums text-foreground-muted">{due.split('-').reverse().join('/')}</time>}
                  </div>
                  <fieldset disabled={!!pending} className="grid min-w-0 gap-3 py-2 sm:grid-cols-2">
                    <legend className="text-xs text-foreground-muted">Prioridade {priorities[step.priority].toLowerCase()}</legend>
                    <Select label="Responsável" value={step.assignedUserId} onChange={ev => edit(index, { assignedUserId: ev.target.value })}
                      options={[{ value: '', label: 'Sem responsável' }, ...data.members.map(m => ({ value: m.id, label: choiceLabel(m.name, m.id) })),
                        ...(step.unavailable ? [{ value: step.assignedUserId, label: 'Indisponível' }] : [])]} />
                    <Input type="number" label="Dias após a data de referência" min={0} max={maxTaskOffset} required value={step.offset}
                      onChange={ev => edit(index, { offset: ev.target.value })} />
                    <div className="sm:col-span-2"><Textarea label="Instruções" rows={2} maxLength={2000} value={step.description}
                      onChange={ev => edit(index, { description: ev.target.value })} /></div>
                  </fieldset>
                </li>;
              })}
            </ol>
          </section>}
          {unavailable && !model?.generated && <p className="text-sm text-warning">Substitua os responsáveis indisponíveis na prévia.</p>}
        </>}
        {error && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
          {error && <Button type="button" variant="outline" disabled={!!pending} onClick={() => void load()}>Atualizar prévia</Button>}
          <Button type="button" variant="outline" disabled={!!pending} onClick={close}>Fechar</Button>
          {data?.models.length ? <Button type="submit" isLoading={pending === 'generate'}
            disabled={!!pending || !model || model.generated || !reference || unavailable}>Gerar tarefas</Button> : null}
        </div>
      </form>
    </Modal>
  </div>;
}
