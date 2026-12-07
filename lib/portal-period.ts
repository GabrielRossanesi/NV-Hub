import { civilDate } from './civil-date';
import { operationalToday, taskDay } from './task-template-plan';

const dayMs = 86_400_000;
const shift = (date: Date, days: number) => new Date(date.getTime() + days * dayMs);
export const periodChoices = { today: 'Hoje', last7: 'Últimos 7 dias', last15: 'Últimos 15 dias', last30: 'Últimos 30 dias', month: 'Mês atual', previous: 'Mês anterior', custom: 'Período personalizado' } as const;
type Query = Record<string, string | string[] | undefined>;
export const portalParam = (query: Query, key: string) => typeof query[key] === 'string' ? query[key] : '';
export const portalPage = (query: Query) => /^\d{1,4}$/.test(portalParam(query, 'page')) ? Math.max(1, Number(query.page)) : 1;

export function portalPeriod(query: Query, today = operationalToday()) {
  const chosen = portalParam(query, 'period');
  let preset = Object.hasOwn(periodChoices, chosen) ? chosen as keyof typeof periodChoices : 'last30';
  let from = shift(today, -29), to = today;
  const first = civilDate(taskDay(today).slice(0, 7) + '-01');
  if (preset === 'today') from = today;
  if (preset === 'last7') from = shift(today, -6);
  if (preset === 'last15') from = shift(today, -14);
  if (preset === 'month') from = first;
  if (preset === 'previous') {
    to = shift(first, -1);
    from = civilDate(taskDay(to).slice(0, 7) + '-01');
  }
  if (preset === 'custom') {
    try {
      const start = civilDate(portalParam(query, 'from')), end = civilDate(portalParam(query, 'to'));
      if (start > end || end > today || end.getTime() - start.getTime() >= 366 * dayMs || start.getUTCFullYear() < 2020) throw new Error('Período inválido.');
      from = start; to = end;
    } catch { preset = 'last30'; }
  }
  const days = Math.round((to.getTime() - from.getTime()) / dayMs) + 1;
  return { preset, start: taskDay(from), end: taskDay(to), days,
    previousStart: taskDay(shift(from, -days)), previousEnd: taskDay(shift(from, -1)) };
}

export function portalInstants(start: string, end: string) {
  return { gte: new Date(`${start}T00:00:00-03:00`), lt: new Date(`${taskDay(shift(civilDate(end), 1))}T00:00:00-03:00`) };
}
