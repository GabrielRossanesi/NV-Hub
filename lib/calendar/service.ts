import { renew } from './channels';
import prisma from '../prisma';
import {
  accountKey,
  config,
  ensure,
  fresh,
  hash,
  readSettings,
  saveSettings,
  scope,
  scoped,
  spaceKey,
  unseal,
  type Actor,
  type Credentials,
  type DB,
  type Settings,
} from './context';
import { connect, disconnect, edit, failure, google, mirror, sources } from './google';
import { change, pull } from './events';
import { mirrorChanges } from './mirrors';
import { editableRole, type CalendarCommand, type CalendarView, type Options, type Reply } from './model';

function options(
  input: Options,
  s: Settings,
  access: Pick<CalendarView, 'canWrite' | 'canPublish' | 'mirrorScope' | 'editScope'>,
): Options {
  ensure(Array.isArray(input.visible) && Array.isArray(input.editable) && typeof input.target === 'string');
  const visible = [...new Set(input.visible)],
    editable = [...new Set(input.editable)];
  ensure(visible.every((id) => s.sources.some((c) => c.id === id)));
  ensure(
    editable.every(
      (id) =>
        access.canWrite &&
        access.editScope &&
        visible.includes(id) &&
        s.sources.some((c) => c.id === id && editableRole(c.role)),
    ),
  );
  ensure(!input.target || editable.includes(input.target));
  ensure(!(input.tasks || input.publications) || (access.canWrite && access.mirrorScope));
  ensure(!input.publications || access.canPublish);
  return {
    visible,
    editable,
    target: input.target,
    tasks: input.tasks === true,
    publications: input.publications === true,
    reschedule: input.tasks === true && input.reschedule === true,
  };
}
async function link(tx: DB, a: Actor, s: Settings, cmd: Extract<CalendarCommand, { kind: 'link' }>) {
  ensure(
    typeof cmd.id === 'string' && typeof cmd.title === 'string' && cmd.title.trim() && cmd.title.length <= 180,
    'invalid',
  );
  const event = await tx.calendarEvent.findFirst({ where: { ...scope(a), id: cmd.id } });
  ensure(
    event && s.options.visible.includes(event.calendar) && (event.payload as { etag: string }).etag === cmd.etag,
    'conflict',
  );
  if (s.links[cmd.id]) return s.links[cmd.id];
  const task = await tx.task.create({
    data: {
      organizationId: a.organizationId,
      title: cmd.title.trim(),
      assignedUserId: a.userId,
      priority: 'medium',
      dueDate: new Date(event.firstDay + 'T00:00:00Z'),
    },
  });
  await tx.auditLog.create({ data: { ...scope(a), action: 'TASK_CREATED', target: task.id } });
  s.links[cmd.id] = task.id;
  return task.id;
}
export async function execute(a: Actor, cmd: CalendarCommand): Promise<Reply> {
  if (!config()) return { status: 'disabled' };
  return scoped(
    a,
    async (tx, access): Promise<Reply> => {
      if (cmd.kind === 'connect') {
        ensure(a.sessionId && (cmd.level === 'read' || access.canWrite));
        return { status: 'redirect', url: await connect(tx, a, cmd.level) };
      }
      const account = await tx.calendarAccount.findUnique({ where: accountKey(a) });
      if (!account?.secret) return { status: 'disconnected' };
      const c = unseal<Credentials>(account.secret, 'google', a.userId);
      if (cmd.kind === 'disconnect') {
        ensure(a.sessionId);
        return { status: await disconnect(tx, a, c) };
      }
      const where = spaceKey(a);
      const row = await tx.calendarSpace.findUnique({ where });
      const s = row ? readSettings(row.settings, a) : fresh();
      const permissions = {
        ...access,
        editScope: c.scopes.includes(edit),
        mirrorScope: c.scopes.includes(mirror),
      };
      const g = google(tx, a, c);
      let revision = row?.revision ?? 0,
        status = row?.status ?? 'pending',
        synced = row?.syncedAt ?? null;
      let taskId: string | undefined;
      if (cmd.kind !== 'read') {
        if (!row) await tx.calendarSpace.create({ data: { ...scope(a), settings: saveSettings(s, a) } });
        if (cmd.kind === 'configure' || cmd.kind === 'resolve') ensure(cmd.revision === revision, 'conflict');
        if (cmd.kind === 'configure') {
          const next = options(cmd.options, s, permissions);
          for (const source of s.sources) if (!next.visible.includes(source.id)) delete s.cursors[hash(source.id)];
          s.options = next;
          await tx.calendarEvent.deleteMany({ where: { ...scope(a), calendar: { notIn: next.visible } } });
          status = 'pending';
        }
        if (cmd.kind === 'link') {
          ensure(a.sessionId && access.canWrite);
          taskId = await link(tx, a, s, cmd);
        } else if (cmd.kind === 'save' || cmd.kind === 'remove') {
          ensure(a.sessionId && access.canWrite && permissions.editScope);
          await change(tx, a, s, g, cmd);
        } else {
          ensure(cmd.kind === 'sync' || cmd.kind === 'configure' || cmd.kind === 'resolve');
          const resolving = cmd.kind === 'resolve';
          if (resolving) ensure(a.sessionId && access.canWrite);
          let complete = true;
          try {
            const all = await g.directory();
            s.sources = sources(all).filter((x) => x.id !== s.dedicated);
            const old = s.options;
            const visible = old.visible.filter((id) => s.sources.some((x) => x.id === id));
            const editable = old.editable.filter(
              (id) => visible.includes(id) && s.sources.some((x) => x.id === id && editableRole(x.role)),
            );
            for (const id of old.visible)
              if (!visible.includes(id)) {
                await tx.calendarEvent.deleteMany({ where: { ...scope(a), calendar: id } });
                delete s.cursors[hash(id)];
              }
            const revoked = visible.length !== old.visible.length || editable.length !== old.editable.length;
            s.options = { ...old, visible, editable, target: editable.includes(old.target) ? old.target : '' };
            const queue = s.sources.filter((source) => visible.includes(source.id));
            for (let i = 0; i < queue.length; i++) {
              const index = (s.turn || 0) % queue.length;
              s.turn = (index + 1) % queue.length;
              if (!(await pull(tx, a, queue[index], s, g))) complete = false;
            }
            if (old.tasks || old.publications) {
              ensure(access.canWrite && permissions.mirrorScope && (!old.publications || access.canPublish));
              if (!(await mirrorChanges(tx, a, s, g, all, resolving))) complete = false;
            }
            try {
              await renew(a, s, g);
            } catch {
              complete = false;
            }
            status = revoked
              ? 'denied'
              : Object.values(s.mirrors).some((x) => x.conflict)
                ? 'conflict'
                : complete
                  ? 'ready'
                  : 'partial';
            if (status === 'ready') synced = new Date();
          } catch (error) {
            status = failure(error);
            if (status === 'denied' || status === 'expired') {
              s.cursors = {};
              await tx.calendarEvent.deleteMany({ where: scope(a) });
            }
          }
        }
        revision++;
        await tx.calendarSpace.update({
          where,
          data: { revision, settings: saveSettings(s, a), status, syncedAt: synced },
        });
        const nextRun = new Date(
          Date.now() + (status === 'partial' || status === 'failed' ? 60000 : 20 * 3600000),
        );
        await tx.calendarJob.upsert({ where, create: { ...scope(a), nextRun }, update: { nextRun } });
      }
      return {
        status,
        taskId,
        view: {
          ...permissions,
          email: c.email,
          options: s.options,
          sources: s.sources,
          status,
          revision,
          syncedAt: synced?.toISOString() || '',
          conflicts: Object.values(s.mirrors).filter((x) => x.conflict).length,
        },
      };
    },
    cmd.kind !== 'read',
  );
}

export async function due() {
  const start = Date.now();
  const jobs = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('nvhub.calendar_scheduler','on',true)`;
    return tx.calendarJob.findMany({
      where: { nextRun: { lte: new Date() } },
      orderBy: { nextRun: 'asc' },
      take: 30,
    });
  });
  let processed = 0;
  for (const job of jobs) {
    if (Date.now() - start > 23000) break;
    const actor = scope(job);
    try {
      await execute(actor, { kind: 'sync' });
    } catch {
      // Never let a revoked membership starve the rest of the queue.
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('nvhub.calendar_uid',${actor.userId},true),set_config('nvhub.calendar_org',${actor.organizationId},true)`;
        await tx.calendarJob.updateMany({
          where: { ...actor, nextRun: job.nextRun },
          data: { nextRun: new Date(Date.now() + 86400000) },
        });
      });
    }
    processed++;
  }
  return { processed, remaining: jobs.length - processed };
}
