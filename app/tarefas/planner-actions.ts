'use server';

import { config, personal, readSettings, scoped, spaceKey, type Actor, type DB, type Settings } from '../../lib/calendar/context';
import type { Source } from '../../lib/calendar/model';
import { publicationResponsibles } from '../../lib/publication-responsibles';
import { Prisma } from '@prisma/client';
import prisma from '../../lib/prisma';
import { literal, pageScope, windowFor } from '../../lib/page-query';
import { monthDates, plannerDate, weekDates, type PlannerItem } from '../../lib/planner';

type Query = { org: string; calendar?: string; selectedDate: string; today: string; period: string; scope: string;
  search: string; kind: string; client: string; responsible: string; showDone: boolean };
type Row = PlannerItem & { pos: bigint; bucket: string; n: number; tasks: number; events: number; finished: number; dayTotal: number;
  priority: string; channels: string[] | null; platform: string };

export async function plannerPage(q: Query, requested: number) {
  const { features } = await pageScope(q.org, 'tasks');
  const { selectedDate, today, search, client, responsible, kind, scope } = q;
  if (!plannerDate(selectedDate) || !plannerDate(today) || selectedDate !== plannerDate(selectedDate) || today !== plannerDate(today))
    throw new Error('Data inválida.');
  const days = q.period === 'month' ? monthDates(selectedDate) : weekDates(selectedDate);
  const bucket = scope === 'overdue' || scope === 'undated' ? scope : selectedDate;
  const size = windowFor(0, 1).take;
  const page = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 10000000) : 1;
  // Each activity may appear in its calendar day and in a global pending queue.
  // Rank after filtering, before limiting previews. Media and notes are detail-only.
  async function read(withPublications: boolean, db: DB = prisma, actor?: Actor, state?: Settings, canWrite=false, status='') {
    const account = state && actor ? { sources:state.sources.filter(s=>state.options.visible.includes(s.id)),
      editable:canWrite?state.options.editable:[], target:state.options.target, status } : undefined;
    const legacy = withPublications ? await publicationResponsibles(db, q.org, false) : [];
    const name = legacy.find(option => option.value === responsible)?.label;
    const personFilter = responsible === 'all' ? Prisma.empty
      : responsible.startsWith('id:') ? Prisma.sql`AND "responsibleUserId"=${responsible.slice(3)}`
      : /^legacy:[a-f0-9]{64}$/.test(responsible)
        ? name === undefined ? Prisma.sql`AND false`
          : Prisma.sql`AND kind='publication' AND "responsibleUserId" IS NULL AND "responsibleUser"=${name}`
        : Prisma.sql`AND "responsibleUser"=${responsible === 'none' ? '' : responsible}`;
    const publications = withPublications ? Prisma.sql`UNION ALL
      SELECT 'publication:' || p.id, 'publication', coalesce(nullif(left(split_part(trim(p.caption), chr(10), 1), 110),''),'Publicação sem legenda'),
        CASE WHEN p."scheduledDate" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}($|T)' THEN left(p."scheduledDate",10) ELSE '' END,
        coalesce(p."clientId",''), coalesce(nullif(p."companyName",''),p."clientName",''), p."responsibleUser", p."responsibleUserId", p.status,
        p.status='posted', '', p.channels::jsonb, p.platform, NULL::jsonb, ${search ? Prisma.sql`p.caption` : Prisma.sql`''`}
      FROM publication p WHERE p."organizationId"=${q.org} AND p."archivedAt" IS NULL AND p.status <> 'archived'
        AND (p."scheduledDate" < ${days[days.length - 1] + 'Z'} OR p."scheduledDate" < ${today}
          OR p."scheduledDate" !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}($|T)')` : Prisma.empty;
    const selected: Source[] = (account?.sources??[]).filter(s=>!q.calendar||q.calendar==='all'||s.id===q.calendar);
    const calendarRows = actor && selected.length && kind!=='task' && kind!=='publication' ? Prisma.sql`UNION ALL
      SELECT 'event:'||e.id, 'event', e.title, to_char(day,'YYYY-MM-DD'), '', '', '', ${actor.userId}, 'busy', false,
        '', NULL::jsonb, '', e.payload, ''
      FROM calendar_event e CROSS JOIN LATERAL generate_series(
        greatest(e."firstDay"::date,${days[0]}::date),least(e."lastDay"::date,${days[days.length-1]}::date),interval '1 day') day
      WHERE e."userId"=${actor.userId} AND e."organizationId"=${q.org}
        AND e.calendar IN (${Prisma.join(selected.map(s=>s.id))})
        AND e."lastDay">=${days[0]} AND e."firstDay"<=${days[days.length-1]}` : Prisma.empty;
    const rows = await db.$queryRaw<Row[]>`
      WITH items(id,kind,title,date,"clientId","clientName","responsibleUser","responsibleUserId",status,done,priority,channels,platform,appointment,details) AS (
        SELECT 'task:' || t.id, 'task', t.title, coalesce(to_char(t."dueDate",'YYYY-MM-DD'),''),
          coalesce(t."clientId",''), coalesce(c."companyName",''), coalesce(u.name,''), t."assignedUserId", t.status,
          t.status='completed', t.priority, NULL::jsonb, '', NULL::jsonb, ${search ? Prisma.sql`t.description` : Prisma.sql`''`}
        FROM task t LEFT JOIN client c ON c.id=t."clientId" AND c."organizationId"=t."organizationId"
          LEFT JOIN "user" u ON u.id=t."assignedUserId"
        WHERE t."organizationId"=${q.org} AND t.status NOT IN ('archived','cancelled')
          AND (t."dueDate" IS NULL OR t.status='overdue' OR t."dueDate" < ${today}::date OR
            t."dueDate" BETWEEN ${days[0]}::date AND ${days[days.length - 1]}::date + interval '1 day')
        ${publications}
        ${calendarRows}
      ), visible AS (
        SELECT *, count(*) FILTER (WHERE kind<>'event' AND date=${selectedDate}) OVER ()::int AS "dayTotal",
          count(*) FILTER (WHERE kind<>'event' AND date=${selectedDate} AND done) OVER ()::int AS finished
        FROM items
      ), ranked AS (
        SELECT id, kind, title, date, "clientId", "clientName", "responsibleUser", status, done, priority, channels, platform, appointment,
          bucket, finished, "dayTotal", count(*) OVER w::int n, count(*) FILTER (WHERE kind='task') OVER w::int tasks, count(*) FILTER (WHERE kind='event') OVER w::int events,
          row_number() OVER (PARTITION BY bucket ORDER BY done, date, appointment->>'start' NULLS LAST, CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'low' THEN 3 ELSE 2 END, title, id) pos
        FROM visible CROSS JOIN LATERAL unnest(ARRAY[
          CASE WHEN date BETWEEN ${days[0]} AND ${days[days.length - 1]} THEN date END,
          CASE WHEN kind<>'event' AND NOT done AND ((date<>'' AND date<${today}) OR status='overdue') THEN 'overdue' END,
          CASE WHEN NOT done AND date='' THEN 'undated' END]) AS buckets(bucket)
        WHERE bucket IS NOT NULL AND (${q.showDone === true} OR NOT done)
          ${kind === 'all' ? Prisma.empty : Prisma.sql`AND kind=${kind}`}
          ${client === 'all' ? Prisma.empty : Prisma.sql`AND "clientId"=${client === 'none' ? '' : client}`}
          ${q.calendar && q.calendar!=='all'?Prisma.sql`AND kind='event'`:Prisma.empty}
          ${personFilter}
          ${search ? Prisma.sql`AND concat_ws(' ',title,"clientName","responsibleUser",details) ILIKE ${'%' + literal(search.slice(0, 140)) + '%'}` : Prisma.empty}
        WINDOW w AS (PARTITION BY bucket)
      )
      SELECT * FROM ranked WHERE pos<=3 /* previews */ OR (bucket=${bucket} AND pos BETWEEN
        least(${page - 1}, (n-1)/${size}::int)*${size}+1 AND (least(${page - 1}, (n-1)/${size}::int)+1)*${size})
      ORDER BY bucket, pos`;
    const groups: Record<string, { n: number; tasks: number; events:number; items: Row[] }> = {};
    const info = windowFor(rows.find(row => row.bucket === bucket)?.n ?? 0, page);
    const agenda: Row[] = [];
    // SQL returns at most three previews per bucket plus the requested agenda page.
    for (const row of rows) {
      if(row.appointment && state && account){
        const appt=row.appointment;
        appt.writable=appt.writable && account.editable.includes(appt.calendar);
        appt.taskId=state.links[appt.id];
      }
      const group = groups[row.bucket] ??= { n: row.n, tasks: row.tasks, events:row.events, items: [] };
      if (group.items.length < 3) group.items.push(row);
      if (row.bucket === bucket && row.pos > info.skip) agenda.push(row);
    }
    return { ...info, account, groups, agenda, legacy, finished: rows[0]?.finished ?? 0, dayTotal: rows[0]?.dayTotal ?? 0,
      publicationError: features.publications && !withPublications };
  }
  async function load(withPublications:boolean){
    if(!config())return read(withPublications);
    try{
      const actor=await personal(q.org);
      return await scoped(actor,async(tx,access)=>{
        const row=await tx.calendarSpace.findUnique({where:spaceKey(actor)});
        const data=row?readSettings(row.settings,actor):undefined;
        return read(withPublications,tx,actor,data,access.canWrite,row?.status);
      },false);
    }catch{
      return read(withPublications);
    }
  }
  if (!features.publications) return load(false);
  try { return await load(true); } catch { return load(false); }
}
