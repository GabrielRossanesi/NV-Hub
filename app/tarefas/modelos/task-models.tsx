'use client';

import { ArrowLeft, Plus, Repeat2, Rows3, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';
import Badge from '../../../components/ui/badge';
import Button from '../../../components/ui/button';
import Input from '../../../components/ui/input';
import Modal from '../../../components/ui/modal';
import { PageHeader } from '../../../components/ui/page-header';
import Select, { type SelectOption } from '../../../components/ui/select';
import Textarea from '../../../components/ui/textarea';
import { civilDate } from '../../../lib/civil-date';
import { addTaskDays, frequencies, maxTaskOffset, maxTemplateSteps, nextTaskOccurrence, priorities, taskDay, type TaskFrequency, type TemplateStep } from '../../../lib/task-template-plan';
import { applyTaskTemplate, archiveTaskTemplate, saveTaskSchedule, saveTaskTemplate, setTaskSchedulePaused } from './actions';

type Schedule = {
  id: string; clientId: string | null; clientUnavailable: boolean; frequency: TaskFrequency; startDate: string;
  endDate: string; nextDate: string | null; paused: boolean; issue: string | null;
};
type Model = { id: string; name: string; serviceId: string | null; steps: TemplateStep[]; schedules: Schedule[] };
type ServiceOption = SelectOption & { active: boolean };
type Dialog =
  | { kind: 'model'; model?: Model }
  | { kind: 'apply'; model: Model; requestId: string }
  | { kind: 'schedule'; model: Model; schedule?: Schedule; requestId?: string }
  | { kind: 'archive'; model: Model };
type Props = {
  workspaceId: string; canWrite: boolean; canSchedule: boolean; schedulerEnabled: boolean; today: string; models: Model[];
  clients: SelectOption[]; members: SelectOption[];
  services: ServiceOption[] | null;
};
type Result<T> = { ok: true; data: T } | { ok: false; error: string };
const dateLabel = (date: string) => date.split('-').reverse().join('/');
const blankStep = (): TemplateStep => ({ title: '', description: '', assignedUserId: '', priority: 'medium', offset: 0 });
const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));
const panel = 'rounded-lg border border-border bg-surface';
const countLabel = ({ count }: { count: number }) => count === 1 ? '1 tarefa disponível no Planner.' : `${count} tarefas disponíveis no Planner.`;

export default function TaskModels({ workspaceId, canWrite, canSchedule, schedulerEnabled, today, models, clients, members, services }: Props) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  function open(value: Dialog) {
    setError('');
    setDialog(value);
  }

  async function run<T>(operation: () => Promise<Result<T>>, label: string | ((result: T) => string)) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await operation();
      if (!result.ok) { setError(result.error); return; }
      setNotice(typeof label === 'string' ? label : label(result.data));
      setDialog(null);
      router.refresh();
    } catch {
      setError('A solicitação foi interrompida. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  const close = () => { if (!busy) { setDialog(null); setError(''); } };
  const title = dialog?.kind === 'model' ? (dialog.model ? 'Editar modelo' : 'Novo modelo')
    : dialog?.kind === 'apply' ? 'Gerar tarefas agora'
    : dialog?.kind === 'schedule' ? (dialog.schedule ? 'Editar recorrência' : 'Agendar recorrência') : 'Arquivar modelo';

  return <div className="space-y-6">
    <Link href="/tarefas" prefetch={false} className="inline-flex items-center gap-2 rounded text-sm font-medium text-foreground-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary">
      <ArrowLeft className="size-4" aria-hidden="true" /> Voltar para Tarefas
    </Link>
    <PageHeader variant="operational" title="Modelos e recorrências" description="Reutilize etapas de trabalho e agende a criação de tarefas no Planner."
      actions={canWrite && <Button onClick={() => open({ kind: 'model' })}><Plus className="mr-2 size-4" aria-hidden="true" /> Novo modelo</Button>} />
    {!schedulerEnabled && <p className="rounded-md border border-border bg-surface-subtle px-4 py-3 text-sm text-foreground-muted">A geração automática está desativada. As recorrências podem ser salvas em pausa e os modelos podem gerar tarefas manualmente.</p>}
    {notice && <p role="status" className="rounded-md bg-success-subtle px-4 py-3 text-sm text-success">{notice}</p>}
    {!dialog && error && <Feedback error={error} />}
    {models.length === 0 && <section className={`${panel} px-5 py-10 text-center`}>
      <Rows3 className="mx-auto mb-3 size-6 text-primary" aria-hidden="true" />
      <h2 className="font-semibold">Nenhum modelo cadastrado</h2>
      <p className="mx-auto mt-1 max-w-md text-sm text-foreground-muted">Um modelo guarda as etapas, os responsáveis e os prazos de uma rotina para você reutilizar.</p>
    </section>}
    {models.map(model => <section key={model.id} className={panel}>
      <header className="flex flex-col gap-4 p-5 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <h2 className="break-words text-section-title font-semibold">{model.name}</h2>
          {model.serviceId && <p className="mt-1 break-words text-sm text-primary">Onboarding · {services?.find(service => service.value === model.serviceId)?.label}</p>}
          <p className="mt-1 text-sm text-foreground-muted">{model.steps.length === 1 ? '1 etapa' : `${model.steps.length} etapas`} · {model.schedules.filter(schedule => !schedule.paused && schedule.nextDate).length} recorrências ativas</p>
        </div>
        {canWrite && <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => open({ kind: 'apply', model, requestId: window.crypto.randomUUID() })}>Gerar agora</Button>
          {canSchedule && <Button variant="outline" size="sm" disabled={busy} onClick={() => open({ kind: 'schedule', model, requestId: window.crypto.randomUUID() })}><Repeat2 className="mr-1.5 size-4" aria-hidden="true" /> Agendar</Button>}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => open({ kind: 'model', model })}>Editar modelo</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => open({ kind: 'archive', model })}>Arquivar</Button>
        </div>}
      </header>
      <details className="border-t border-border px-5 py-3 text-sm">
        <summary className="cursor-pointer font-medium text-foreground-muted focus-visible:outline-2 focus-visible:outline-primary">Ver etapas</summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 marker:text-foreground-muted">
          {model.steps.map((step, index) => <li key={index} className="break-words">
            <span className="font-medium">{step.title}</span>
            <span className="text-foreground-muted"> · {step.offset ? `+${step.offset} ${step.offset === 1 ? 'dia' : 'dias'}` : 'No dia'} · {priorities[step.priority]} · {members.find(member => member.value === step.assignedUserId)?.label ?? (step.assignedUserId ? 'Responsável indisponível' : 'Sem responsável')}</span>
          </li>)}
        </ol>
      </details>
      {model.schedules.length > 0 && <ul className="divide-y divide-border border-t border-border bg-surface-subtle">
        {model.schedules.map(schedule => <li key={schedule.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{frequencies[schedule.frequency]}
              <Badge variant={schedule.paused ? 'warning' : schedule.nextDate ? 'success' : 'muted'}>{schedule.paused ? 'Pausada' : schedule.nextDate ? 'Ativa' : 'Encerrada'}</Badge>
            </p>
            <p className="break-words text-sm text-foreground-muted">{clients.find(client => client.value === schedule.clientId)?.label ?? (schedule.clientUnavailable ? 'Cliente indisponível' : 'Sem cliente')}
              {schedule.nextDate && !schedule.paused && ` · Próxima geração em ${dateLabel(schedule.nextDate)}`}
              {schedule.endDate && ` · Até ${dateLabel(schedule.endDate)}`}
            </p>
            {schedule.issue && <p className="text-sm text-warning">{schedule.issue}</p>}
          </div>
          {canSchedule && <div className="flex shrink-0 flex-wrap gap-1">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => open({ kind: 'schedule', model, schedule })}>Editar</Button>
            {schedule.nextDate && <Button size="sm" variant="outline" disabled={busy || (schedule.paused && !schedulerEnabled)} onClick={() => void run(
              () => setTaskSchedulePaused(workspaceId, schedule.id, !schedule.paused), result => {
                if (!schedule.paused) return 'Recorrência pausada.';
                if (result.ended) return 'Recorrência encerrada. A data final já passou.';
                return result.count ? `Recorrência retomada. ${countLabel(result)}` : 'Recorrência retomada.';
              },
            )}>{schedule.paused ? 'Retomar' : 'Pausar'}</Button>}
          </div>}
        </li>)}
      </ul>}
    </section>)}
    {dialog && <Modal isOpen onClose={close} title={title} size={dialog.kind === 'model' ? 'lg' : 'md'}>
      {dialog.kind === 'model' && <ModelForm model={dialog.model} members={members} services={services} busy={busy} error={error} close={close}
        save={(name, steps, serviceId) => run(() => saveTaskTemplate({ workspaceId, id: dialog.model?.id, name, steps, serviceId }), 'Modelo salvo.')} />}
      {dialog.kind === 'apply' && <OccurrenceForm model={dialog.model} today={today} clients={clients} busy={busy} error={error} close={close}
        save={({ clientId, startDate }) => run(() => applyTaskTemplate({ workspaceId, templateId: dialog.model.id, clientId, date: startDate, requestId: dialog.requestId }), countLabel)} />}
      {dialog.kind === 'schedule' && <OccurrenceForm model={dialog.model} recurring schedulerEnabled={schedulerEnabled} schedule={dialog.schedule} today={today} clients={clients} busy={busy} error={error} close={close}
        save={values => run(() => saveTaskSchedule({ ...values, workspaceId, id: dialog.schedule?.id, requestId: dialog.requestId, templateId: dialog.model.id }), result =>
          result.count ? `Recorrência salva. ${countLabel(result)}` : result.paused ? 'Recorrência salva em pausa.' : 'Recorrência salva.')} />}
      {dialog.kind === 'archive' && <div className="space-y-4">
        <p className="text-sm text-foreground-muted">Arquivar “{dialog.model.name}” interrompe suas recorrências. As tarefas já geradas seguem no Planner.</p>
        <Feedback error={error} />
        <FormFooter busy={busy} close={close}><Button variant="danger" isLoading={busy} onClick={() => void run(() => archiveTaskTemplate(workspaceId, dialog.model.id), 'Modelo arquivado.')}>Arquivar modelo</Button></FormFooter>
      </div>}
    </Modal>}
  </div>;
}

function Feedback({ error }: { error: string }) {
  return error ? <p role="alert" className="rounded-md bg-danger-subtle px-3 py-2 text-sm text-danger">{error}</p> : null;
}

function FormFooter({ busy, close, children }: { busy: boolean; close: () => void; children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-4">
    <Button type="button" variant="outline" disabled={busy} onClick={close}>Cancelar</Button>
    {children}
  </div>;
}

function ModelForm({ model, members, services, busy, error, close, save }: {
  model?: Model; members: SelectOption[]; services: ServiceOption[] | null; busy: boolean; error: string; close: () => void;
  save: (name: string, steps: TemplateStep[], serviceId?: string | null) => Promise<void>;
}) {
  const [name, setName] = useState(model?.name ?? '');
  const [serviceId, setServiceId] = useState(model?.serviceId ?? '');
  const [steps, setSteps] = useState(() => (model?.steps ?? [blankStep()]).map((step, id) => ({ id, ...step })));
  const [nextId, setNextId] = useState(steps.length);
  const update = (id: number, value: Partial<TemplateStep>) => setSteps(previous => previous.map(step => step.id === id ? { ...step, ...value } : step));
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save(name, steps.map(({ title, description, assignedUserId, priority, offset }) => ({ title, description, assignedUserId, priority, offset })),
      services === null || serviceId === (model?.serviceId ?? '') ? undefined : serviceId || null);
  };
  return <form className="space-y-4" onSubmit={submit}>
    <Input label="Nome do modelo" value={name} required maxLength={120} onChange={event => setName(event.target.value)} disabled={busy} />
    {services !== null && <div className="space-y-1">
      <Select label="Serviço para onboarding" value={serviceId} placeholder="Sem vínculo com serviço" disabled={busy}
        options={services.filter(service => service.active || service.value === model?.serviceId).map(service => ({
          value: service.value, label: service.active ? service.label : `${service.label} · Inativo no catálogo`,
        }))}
        onChange={event => setServiceId(event.target.value)} />
      <p className="text-xs text-foreground-muted">Ao vincular um serviço, o modelo fica disponível para gerar tarefas no perfil dos clientes que o contrataram.</p>
    </div>}
    {steps.map((step, index) => <fieldset key={step.id} className="space-y-3 rounded-lg border border-border p-4" disabled={busy}>
      <legend className="px-1 text-sm font-medium">Etapa {index + 1}</legend>
      <div className="flex items-end gap-2">
        <Input label="Título da tarefa" value={step.title} required maxLength={160} onChange={event => update(step.id, { title: event.target.value })} />
        <Button type="button" variant="ghost" className="shrink-0" disabled={steps.length === 1} aria-label={`Remover etapa ${index + 1}`} onClick={() => setSteps(previous => previous.filter(item => item.id !== step.id))}><Trash2 className="size-4" aria-hidden="true" /></Button>
      </div>
      <Textarea label="Descrição (opcional)" rows={2} value={step.description} maxLength={2000} onChange={event => update(step.id, { description: event.target.value })} />
      <div className="grid gap-3 sm:grid-cols-3">
        <Select label="Responsável" value={step.assignedUserId} placeholder="Sem responsável" onChange={event => update(step.id, { assignedUserId: event.target.value })}
          options={step.assignedUserId && !members.some(member => member.value === step.assignedUserId)
            ? [...members, { value: step.assignedUserId, label: 'Responsável indisponível' }] : members} />
        <Select label="Prioridade" value={step.priority} options={options(priorities)} onChange={event => update(step.id, { priority: event.target.value as TemplateStep['priority'] })} />
        <Input label="Prazo em dias (0 = no dia)" type="number" required min={0} max={maxTaskOffset} value={Number.isNaN(step.offset) ? '' : step.offset}
          onChange={event => update(step.id, { offset: event.target.valueAsNumber })} />
      </div>
    </fieldset>)}
    <Button variant="outline" type="button" size="sm" disabled={busy || steps.length >= maxTemplateSteps}
      onClick={() => { setSteps(previous => [...previous, { ...blankStep(), id: nextId }]); setNextId(nextId + 1); }}><Plus className="mr-1.5 size-4" aria-hidden="true" /> Adicionar etapa</Button>
    <Feedback error={error} />
    <FormFooter busy={busy} close={close}><Button type="submit" isLoading={busy}>Salvar modelo</Button></FormFooter>
  </form>;
}

function OccurrenceForm({ model, today, clients, recurring, schedulerEnabled, schedule, busy, error, close, save }: {
  model: Model; today: string; clients: SelectOption[]; recurring?: boolean; schedulerEnabled?: boolean; schedule?: Schedule; busy: boolean;
  error: string; close: () => void;
  save: (values: { clientId: string; startDate: string; endDate: string; frequency: TaskFrequency }) => Promise<void>;
}) {
  const [clientId, setClientId] = useState(schedule?.clientUnavailable ? '__unavailable__' : (schedule?.clientId ?? ''));
  const [startDate, setStartDate] = useState(schedule?.startDate ?? today);
  const [endDate, setEndDate] = useState(schedule?.endDate ?? '');
  const [frequency, setFrequency] = useState<TaskFrequency>(schedule?.frequency ?? 'weekly');
  let firstDate: Date | null = null;
  const occurrences: string[] = [];
  try {
    firstDate = civilDate(startDate);
    if (recurring) {
      const end = endDate ? civilDate(endDate) : null;
      firstDate = nextTaskOccurrence(firstDate, frequency, civilDate(today), end);
      let date = firstDate;
      while (date && occurrences.length < 3) {
        occurrences.push(dateLabel(taskDay(date)));
        date = nextTaskOccurrence(civilDate(startDate), frequency, addTaskDays(date, 1), end);
      }
    }
  } catch { /* Empty or partial dates are allowed while editing. */ }
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    void save({ clientId, startDate, endDate, frequency });
  }}>
    <p className="break-words text-sm font-medium">{model.name}</p>
    {clients.length > 0 || schedule?.clientUnavailable ? <Select label="Cliente" value={clientId} placeholder="Sem cliente" disabled={busy}
      options={schedule?.clientUnavailable ? [{ value: '__unavailable__', label: 'Cliente indisponível · escolha outro ou deixe sem cliente' }, ...clients] : clients}
      onChange={event => setClientId(event.target.value)} /> : null}
    {recurring && <Select label="Frequência" value={frequency} options={options(frequencies)} disabled={busy} onChange={event => setFrequency(event.target.value as TaskFrequency)} />}
    <div className="grid gap-3 sm:grid-cols-2">
      <Input label={recurring ? 'Data inicial' : 'Data de referência'} type="date" required value={startDate} min={recurring && !schedule ? today : undefined} disabled={busy} onChange={event => setStartDate(event.target.value)} />
      {recurring && <Input label="Data final (opcional)" type="date" value={endDate} min={startDate} disabled={busy} onChange={event => setEndDate(event.target.value)} />}
    </div>
    {recurring && <p className="text-xs text-foreground-muted">{schedulerEnabled ? 'Se a recorrência estiver ativa e começar hoje, as tarefas de hoje são criadas ao salvar. As demais são verificadas diariamente a partir das 5h, no horário de Brasília.' : 'A recorrência será salva em pausa. Você poderá retomá-la quando a geração automática for habilitada.'} Se o mês for mais curto, a rotina mensal usa o último dia.</p>}
    {occurrences.length > 0 && <p className="text-sm text-foreground-muted">{schedulerEnabled ? 'Próximas gerações' : 'Prévia do calendário'} · {occurrences.join(' · ')}</p>}
    {recurring && startDate && !firstDate && <p className="text-sm text-warning">O período informado não inclui uma próxima ocorrência.</p>}
    {firstDate && <div className="rounded-lg border border-border bg-surface-subtle p-3">
      <h4 className="mb-2 text-sm font-semibold">{recurring ? 'Prazos da próxima geração' : 'Prévia dos prazos'}</h4>
      <ul className="space-y-1.5 text-sm">{model.steps.map((step, index) => <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 break-words">{step.title}</span>
        <time className="shrink-0 tabular-nums text-foreground-muted" dateTime={taskDay(addTaskDays(firstDate, step.offset))}>{dateLabel(taskDay(addTaskDays(firstDate, step.offset)))}</time>
      </li>)}</ul>
    </div>}
    <Feedback error={error} />
    <FormFooter busy={busy} close={close}><Button type="submit" disabled={!firstDate || clientId === '__unavailable__'} isLoading={busy}>{recurring ? 'Salvar recorrência' : 'Gerar tarefas'}</Button></FormFooter>
  </form>;
}
