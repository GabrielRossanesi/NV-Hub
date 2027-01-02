'use client';
import { useState, useRef } from 'react';
import Link from 'next/link';
import { calendar } from '../../app/perfil/calendar-actions';
import {
  messages,
  type Appointment,
  type CalendarCommand,
  type Source,
  type Draft,
} from '../../lib/calendar/model';
import { useUnsaved } from '../../hooks/useUnsaved';
import Button from './button';
import Input from './input';
import Select from './select';
import Modal from './modal';

export default function CalendarEditor({
  org,
  day,
  event,
  sources,
  target,
  editable,
  canWrite,
  close,
  reload,
}: {
  org: string;
  day: string;
  event?: Appointment;
  sources: Source[];
  target: string;
  editable: string[];
  canWrite: boolean;
  close: () => void;
  reload: () => void;
}) {
  const initial = event ?? {
    calendar: target,
    title: '',
    description: '',
    start: day + 'T09:00',
    end: day + 'T10:00',
    allDay: false,
    zone: sources.find((s) => s.id === target)?.zone || 'America/Sao_Paulo',
  };
  const [d, set] = useState<Draft>(initial);
  const [title, setTitle] = useState('');
  const [share, setShare] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [intent] = useState(() => crypto.randomUUID());
  const dirty = !!title || JSON.stringify(initial) !== JSON.stringify(d);
  useUnsaved(dirty);
  const writable = canWrite && (!event || event.writable);
  const leave = () => {
    if (!busy && (!dirty || confirm('Descartar alterações?'))) close();
  };
  async function commit(cmd: CalendarCommand) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await calendar(org, cmd);
      if (result.view) {
        reload();
        close();
      } else setStatus(result.status);
    } catch {
      setStatus('failed');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal isOpen onClose={leave} title={event ? 'Compromisso' : 'Novo compromisso'}>
      <div className="space-y-4 text-sm">
        {event && (
          <div className="flex flex-wrap gap-3">
            {event.link && (
              <a href={event.link} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                Abrir no Google Agenda
              </a>
            )}
            {event.meet && (
              <a href={event.meet} target="_blank" rel="noopener noreferrer" className="text-primary underline">
                Entrar no Meet
              </a>
            )}
            {event.recurring && <p>As mudanças se aplicam somente a esta ocorrência.</p>}
            {!writable && <p>Somente leitura. Edite convites ou eventos com convidados no Google.</p>}
          </div>
        )}
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (writable) void commit({ kind: 'save', id: event?.id, etag: event?.etag, draft: d, intent });
          }}
        >
          <fieldset disabled={!writable || busy || share} className="min-w-0 space-y-3">
            <Input
              required
              label="Título"
              maxLength={250}
              value={d.title}
              onChange={(e) => set({ ...d, title: e.target.value })}
            />
            <Select
              label="Agenda"
              disabled={!!event}
              value={d.calendar}
              options={sources
                .filter((s) => event || editable.includes(s.id))
                .map((s) => ({ label: s.name, value: s.id }))}
              onChange={(e) => set({ ...d, calendar: e.target.value })}
            />
            <label className="flex min-h-10 items-center gap-2">
              <input
                type="checkbox"
                checked={d.allDay}
                onChange={(e) =>
                  set({
                    ...d,
                    allDay: e.target.checked,
                    start: d.start.slice(0, 10) + (e.target.checked ? '' : 'T09:00'),
                    end: d.end.slice(0, 10) + (e.target.checked ? '' : 'T10:00'),
                  })
                }
              />
              Dia inteiro
            </label>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <Input
                required
                label="Início"
                type={d.allDay ? 'date' : 'datetime-local'}
                value={d.start}
                onChange={(e) => set({ ...d, start: e.target.value })}
              />
              <Input
                required
                label={d.allDay ? 'Último dia' : 'Término'}
                type={d.allDay ? 'date' : 'datetime-local'}
                value={d.end}
                onChange={(e) => set({ ...d, end: e.target.value })}
              />
            </div>
            {!d.allDay && (
              <Input
                required
                label="Fuso horário"
                list="calendar-zones"
                value={d.zone}
                onChange={(e) => set({ ...d, zone: e.target.value })}
              />
            )}
            <datalist id="calendar-zones">
              {Intl.supportedValuesOf('timeZone').map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
            <label className="block">
              Descrição
              <textarea
                className="mt-1 min-h-20 w-full rounded-md border border-border bg-surface p-3"
                maxLength={8000}
                value={d.description}
                onChange={(e) => set({ ...d, description: e.target.value })}
              />
            </label>
          </fieldset>
          {!event && <p>Privado no Planner. Quem gerencia a agenda de destino no Google pode ver detalhes.</p>}
          {!share && (
            <div className="flex flex-wrap gap-2">
              {writable && (
                <Button disabled={busy || !d.title.trim() || (!!event && !dirty)}>Salvar compromisso</Button>
              )}
              {event && writable && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (confirm('Cancelar este compromisso no Google Agenda?'))
                      void commit({ kind: 'remove', id: event.id, etag: event.etag });
                  }}
                >
                  Cancelar compromisso
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={leave}>
                Fechar
              </Button>
            </div>
          )}
        </form>
        {event && (
          <div className="border-t border-border pt-3">
            {event.taskId ? (
              <Link
                className="text-primary underline"
                href={'/tarefas?tarefa=' + encodeURIComponent(event.taskId)}
              >
                Abrir tarefa vinculada
              </Link>
            ) : (
              canWrite &&
              (share ? (
                <div className="space-y-3">
                  <p>
                    Somente o título abaixo e a data de início ficarão visíveis à equipe como tarefa atribuída a
                    você.
                  </p>
                  <Input
                    label="Título para a equipe"
                    value={title}
                    maxLength={180}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                  <Button
                    disabled={busy || !title.trim()}
                    onClick={() => commit({ kind: 'link', id: event.id, etag: event.etag, title })}
                  >
                    Criar e compartilhar tarefa
                  </Button>
                </div>
              ) : (
                <Button disabled={busy || dirty} variant="outline" onClick={() => setShare(true)}>
                  Criar tarefa vinculada
                </Button>
              ))
            )}
          </div>
        )}
        {status && (
          <p role="alert" className="text-danger">
            {messages[status]}
          </p>
        )}
      </div>
    </Modal>
  );
}
