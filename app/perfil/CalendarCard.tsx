'use client';
import { useEffect, useRef, useState } from 'react';
import { calendar } from './calendar-actions';
import {
  defaults,
  editableRole,
  messages,
  type CalendarCommand,
  type CalendarView,
  type Options,
} from '../../lib/calendar/model';
import Button from '../../components/ui/button';
import Select from '../../components/ui/select';
import { useUnsaved } from '../../hooks/useUnsaved';

export default function CalendarCard({ org, name }: { org: string; name: string }) {
  const [view, setView] = useState<CalendarView>();
  const [status, setStatus] = useState('loading');
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(defaults);
  const pending = useRef(false);
  const dirty = !!view && JSON.stringify(view.options) !== JSON.stringify(draft);
  useUnsaved(dirty);
  useEffect(() => {
    let active = true;
    const url = new URL(location.href);
    const result = url.searchParams.get('agenda');
    if (result) {
      url.searchParams.delete('agenda');
      history.replaceState(null, '', url);
    }
    void calendar(org, { kind: result === 'connected' ? 'sync' : 'read' })
      .then((reply) => {
        if (!active) return;
        setView(reply.view);
        setDraft(reply.view?.options ?? defaults);
        setStatus(result && ['denied', 'failed', 'expired', 'mismatch'].includes(result) ? result : reply.status);
      })
      .catch(() => {
        if (active) setStatus('failed');
      });
    return () => {
      active = false;
    };
  }, [org]);
  async function run(cmd: CalendarCommand) {
    if (pending.current) return;
    if (cmd.kind === 'disconnect' && !confirm('Desconectar em todas as empresas? As cópias no Google permanecem.'))
      return;
    if (dirty && cmd.kind !== 'configure' && !confirm('Descartar preferências ainda não salvas?')) return;
    pending.current = true;
    setBusy(true);
    try {
      const reply = await calendar(org, cmd);
      if (reply.url) {
        location.assign(reply.url);
        return;
      }
      if (reply.view || ['disconnected', 'revoke'].includes(reply.status)) {
        setView(reply.view);
        setDraft(reply.view?.options ?? defaults);
      }
      setStatus(reply.status);
    } catch {
      setStatus('failed');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function set(patch: Partial<Options>) {
    setDraft({ ...draft, ...patch });
  }
  function toggle(id: string, edit: boolean) {
    const change = (ids: string[]) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
    const visible = edit ? draft.visible : change(draft.visible);
    const editable = (edit ? change(draft.editable) : draft.editable).filter((x) => visible.includes(x));
    set({ visible, editable, target: editable.includes(draft.target) ? draft.target : editable[0] || '' });
  }
  const connect = (level: 'read' | 'edit' | 'mirror') => run({ kind: 'connect', level });
  const stamp = view?.syncedAt
    ? new Date(view.syncedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
    : 'Ainda não realizada';
  return (
    <section
      aria-labelledby="calendar-title"
      aria-busy={busy}
      className="rounded-lg border border-border bg-surface p-4 text-sm sm:p-6"
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="calendar-title" className="text-section-title font-semibold">
            Google Agenda
          </h2>
          {view ? (
            <p className="mt-1 break-all">{view.email}</p>
          ) : (
            <p className="mt-2 text-foreground-secondary">
              Veja seus compromissos no Planner. Só você tem acesso aos detalhes.
            </p>
          )}
          <p className="mt-2 text-foreground-secondary" role="status">
            {busy ? 'Sincronizando…' : status === 'loading' ? 'Carregando…' : messages[status]}
          </p>
          {view && <p className="mt-1 text-caption text-foreground-muted">Última sincronização • {stamp}</p>}
        </div>
        {view ? (
          <Button variant="outline" disabled={busy} onClick={() => run({ kind: 'sync' })}>
            Sincronizar agora
          </Button>
        ) : (
          <Button disabled={busy || ['loading', 'disabled'].includes(status)} onClick={() => connect('read')}>
            Conectar conta Google
          </Button>
        )}
      </header>
      {view && (
        <fieldset disabled={busy} className="mt-5 min-w-0 space-y-5 border-t border-border pt-5">
          <legend className="sr-only">Configurações da agenda</legend>
          <div>
            <h3 className="break-words font-semibold">Agendas em {name}</h3>
            <p className="mt-1 text-foreground-muted">A seleção vale apenas para esta empresa.</p>
          </div>
          {view.sources.length > 0 ? (
            <div>
              <div className="grid grid-cols-[1fr_4rem_4rem] gap-1 border-b border-border pb-2 text-center text-caption text-foreground-muted">
                <span className="text-left">Agenda</span>
                <span>Ver</span>
                <span>Editar</span>
              </div>
              {view.sources.map((s) => (
                <div
                  key={s.id}
                  className="grid grid-cols-[minmax(0,1fr)_4rem_4rem] items-center gap-1 border-b border-border"
                >
                  <div className="break-words py-2">
                    {s.name}
                    {!editableRole(s.role) && (
                      <span className="block text-caption text-foreground-muted">Somente leitura</span>
                    )}
                  </div>
                  {(['Ver', 'Editar'] as const).map((label, index) => (
                    <label key={label} className="flex min-h-11 items-center justify-center">
                      <input
                        type="checkbox"
                        className="size-4 accent-violet-600"
                        aria-label={label + ' ' + s.name}
                        disabled={
                          !!index &&
                          (!editableRole(s.role) ||
                            !view.editScope ||
                            !view.canWrite ||
                            !draft.visible.includes(s.id))
                        }
                        checked={(index ? draft.editable : draft.visible).includes(s.id)}
                        onChange={() => toggle(s.id, !!index)}
                      />
                    </label>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <p>Nenhuma agenda disponível. Sincronize para buscar suas agendas.</p>
          )}
          {view.canWrite && !view.editScope && (
            <Button variant="outline" onClick={() => connect('edit')}>
              Autorizar edição no Google
            </Button>
          )}
          {view.canWrite && draft.editable.length > 0 && (
            <Select
              label="Agenda padrão para novos compromissos"
              value={draft.target}
              onChange={(e) => set({ target: e.target.value })}
              options={view.sources
                .filter((s) => draft.editable.includes(s.id))
                .map((s) => ({ value: s.id, label: s.name }))}
            />
          )}
          {view.canWrite && (
            <div className="space-y-3">
              <h3 className="font-semibold">Espelhar no Google</h3>
              <p className="text-foreground-secondary">
                A agenda separada “NV Hub” mostra datas e links privados desta empresa. Desativar o espelhamento
                mantém as cópias existentes.
              </p>
              {view.mirrorScope ? (
                <div>
                  <label className="flex min-h-10 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft.tasks}
                      onChange={(e) => set({ tasks: e.target.checked, reschedule: false })}
                    />
                    Minhas tarefas abertas
                  </label>
                  {draft.tasks && (
                    <label className="flex min-h-10 items-center gap-2 pl-5">
                      <input
                        type="checkbox"
                        checked={draft.reschedule}
                        onChange={(e) => set({ reschedule: e.target.checked })}
                      />
                      Permitir que mudanças no Google alterem o prazo no NV Hub
                    </label>
                  )}
                  {view.canPublish && (
                    <label className="flex min-h-10 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draft.publications}
                        onChange={(e) => set({ publications: e.target.checked })}
                      />
                      Minhas publicações agendadas
                    </label>
                  )}
                </div>
              ) : (
                <Button variant="outline" onClick={() => connect('mirror')}>
                  Autorizar agenda do NV Hub
                </Button>
              )}
            </div>
          )}
          {view.conflicts > 0 && (
            <div role="alert">
              <p>
                {view.conflicts} espelho(s) em conflito. Confira as datas antes de substituir a cópia no Google.
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  if (confirm('Aplicar as datas do NV Hub a todos os espelhos em conflito?'))
                    void run({ kind: 'resolve', revision: view.revision });
                }}
              >
                Usar datas do NV Hub
              </Button>
            </div>
          )}
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            <Button
              disabled={!dirty}
              onClick={() => run({ kind: 'configure', revision: view.revision, options: draft })}
            >
              Salvar preferências
            </Button>
            <Button variant="outline" onClick={() => connect('read')}>
              Reconectar
            </Button>
            <Button variant="ghost" onClick={() => run({ kind: 'disconnect' })}>
              Desconectar
            </Button>
          </div>
        </fieldset>
      )}
    </section>
  );
}
