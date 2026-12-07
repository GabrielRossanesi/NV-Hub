'use client';

import { useState, type FormEvent } from 'react';
import { ClipboardList } from 'lucide-react';
import Link from 'next/link';
import { generateClientOnboarding, getClientOnboardingModels } from '../../app/tarefas/modelos/actions';
import { civilDate } from '../../lib/civil-date';
import { addTaskDays, priorities, taskDay } from '../../lib/task-template-plan';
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
  const unavailable = model?.steps.some(step => step.unavailable);
  let reference: Date | undefined;
  if (date) {
    try { reference = civilDate(date); } catch { /* Allow partial date entry. */ }
  }

  async function load(fresh = false) {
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
    <Modal isOpen={open} onClose={() => { if (!pending) setOpen(false); }} title="Preparar onboarding" size="lg"
      description="Escolha um modelo vinculado a um serviço contratado por este cliente.">
      <form className="space-y-4" onSubmit={generate}>
        {pending === 'load' && <p role="status" className="text-sm text-foreground-muted">Carregando modelos…</p>}
        {data && pending !== 'load' && <>
          {data.models.length > 0 ? <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Modelo de checklist" value={selected} placeholder="Selecione um modelo" disabled={!!pending}
              options={data.models.map(item => ({
                value: item.id, label: `${item.serviceName} · ${item.name}${item.generated ? ' (já gerado)' : ''}`,
              }))} onChange={event => { setSelected(event.target.value); setError(''); }} />
            <Input label="Data de referência" type="date" value={date} disabled={!!pending || !model || model.generated} required
              onChange={event => setDate(event.target.value)} />
          </div> : <p className="rounded-md border border-border bg-surface-subtle p-4 text-sm text-foreground-muted">
            Nenhum modelo foi vinculado aos serviços contratados. Crie ou vincule um em <Link href={modelsHref} className="font-medium text-primary underline underline-offset-2">Modelos e recorrências</Link>.
          </p>}
          {model?.generated && <p className="text-sm text-foreground-muted">Este checklist já foi gerado para o cliente. As tarefas estão na aba Tarefas.</p>}
          {model && !model.generated && reference && <section aria-label="Prévia das tarefas" className="overflow-hidden rounded-lg border border-border">
            <h3 className="border-b border-border bg-surface-subtle px-4 py-3 text-sm font-semibold">Prévia · {model.steps.length} {model.steps.length === 1 ? 'tarefa' : 'tarefas'}</h3>
            <ol className="divide-y divide-border">
              {model.steps.map((step, index) => {
                const due = taskDay(addTaskDays(reference, step.offset));
                return <li key={index} className="space-y-1 px-4 py-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                    <span className="min-w-0 break-words font-medium">{step.title}</span>
                    <time dateTime={due} className="shrink-0 tabular-nums text-foreground-muted">{due.split('-').reverse().join('/')}</time>
                  </div>
                  {step.description && <p className="whitespace-pre-line break-words text-foreground-muted">{step.description}</p>}
                  <p className={step.unavailable ? 'break-words text-warning' : 'break-words text-foreground-muted'}>{step.responsible} · Prioridade {priorities[step.priority].toLowerCase()}</p>
                </li>;
              })}
            </ol>
          </section>}
          {unavailable && !model?.generated && <p className="text-sm text-warning">Atualize os responsáveis indisponíveis em <Link href={modelsHref}
            className="font-medium underline underline-offset-2">Modelos e recorrências</Link> antes de gerar.</p>}
        </>}
        {error && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
          {error && <Button type="button" variant="outline" disabled={!!pending} onClick={() => void load()}>Atualizar prévia</Button>}
          <Button type="button" variant="outline" disabled={!!pending} onClick={() => setOpen(false)}>Fechar</Button>
          {data?.models.length ? <Button type="submit" isLoading={pending === 'generate'}
            disabled={!!pending || !model || model.generated || !reference || unavailable}>Gerar tarefas</Button> : null}
        </div>
      </form>
    </Modal>
  </div>;
}
