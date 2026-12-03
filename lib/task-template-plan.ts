import { civilDate } from './civil-date';
import type { TaskPriority } from '../types';

export const frequencies = {
  daily: 'Diária',
  weekly: 'Semanal',
  monthly: 'Mensal',
} as const;
export type TaskFrequency = keyof typeof frequencies;
export type TemplateStep = {
  title: string;
  description: string;
  assignedUserId: string;
  priority: TaskPriority;
  offset: number;
};
export const maxTemplateSteps = 20;
export const maxTaskOffset = 90;
export const priorities: Record<TaskPriority, string> = {
  low: 'Baixa', medium: 'Média', high: 'Alta', urgent: 'Urgente',
};

function boundedText(value: unknown, max: number, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new Error('Preencha os nomes e respeite os limites dos campos do modelo.');
  }
  return value.trim();
}

export function parseTemplate(input: { name: unknown; steps: unknown }) {
  const name = boundedText(input.name, 120, true);
  if (!Array.isArray(input.steps) || !input.steps.length || input.steps.length > maxTemplateSteps) {
    throw new Error(`O modelo deve ter de 1 a ${maxTemplateSteps} etapas.`);
  }
  const steps = input.steps.map((item: TemplateStep): TemplateStep => {
    if (!item || !Object.hasOwn(priorities, item.priority)) throw new Error('Prioridade inválida.');
    if (!Number.isInteger(item.offset) || item.offset < 0 || item.offset > maxTaskOffset) {
      throw new Error(`Informe um prazo entre 0 e ${maxTaskOffset} dias para cada etapa.`);
    }
    return {
      title: boundedText(item.title, 160, true),
      description: boundedText(item.description, 2000),
      assignedUserId: boundedText(item.assignedUserId, 128),
      priority: item.priority,
      offset: item.offset,
    };
  });
  return { name, steps };
}

export function taskDay(date: Date) {
  return date.toISOString().slice(0, 10);
}

export function operationalToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(now);
  return civilDate(['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value).join('-'));
}

export function addTaskDays(date: Date, days: number) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
}

/** First occurrence on or after the reference date, always using the original month day. */
export function nextTaskOccurrence(start: Date, frequency: TaskFrequency, reference: Date, end?: Date | null): Date | null {
  let date = start;
  if (reference > start) {
    if (frequency === 'monthly') {
      const target = new Date(reference);
      target.setUTCDate(1);
      const day = start.getUTCDate();
      const inMonth = () => {
        const last = new Date(target);
        last.setUTCMonth(last.getUTCMonth() + 1, 0);
        return addTaskDays(target, Math.min(day, last.getUTCDate()) - 1);
      };
      date = inMonth();
      if (date < reference) {
        target.setUTCMonth(target.getUTCMonth() + 1);
        date = inMonth();
      }
    } else {
      const days = frequency === 'daily' ? 1 : 7;
      date = addTaskDays(start, days * Math.ceil((reference.getTime() - start.getTime()) / (days * 86_400_000)));
    }
  }
  return end && date > end ? null : date;
}

export function parseSchedule(input: { frequency: string; startDate: string; endDate: string }) {
  if (!Object.hasOwn(frequencies, input.frequency)) throw new Error('Selecione uma frequência válida.');
  const startDate = civilDate(input.startDate);
  const endDate = input.endDate ? civilDate(input.endDate) : null;
  if (endDate && endDate < startDate) throw new Error('A data final deve ser igual ou posterior à data inicial.');
  return { frequency: input.frequency as TaskFrequency, startDate, endDate };
}
