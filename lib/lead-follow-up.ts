import { civilDate } from './civil-date';

export const leadStages = {
  new: 'Novo', in_progress: 'Em atendimento', qualified: 'Qualificado', won: 'Ganho', lost: 'Perdido',
} as const;
export type LeadStage = keyof typeof leadStages;
export const openLeadStages = ['new', 'in_progress', 'qualified'];
export const contactChannels = { whatsapp: 'WhatsApp', phone: 'Ligação', email: 'E-mail', other: 'Outro canal' } as const;
export type ContactChannel = keyof typeof contactChannels;
export const leadQueueHref = '/trafego/atendimento';
export function leadHref(id: string) { return `${leadQueueHref}/${encodeURIComponent(id)}`; }
export function leadQueueForClient(id?: string) { return id ? `${leadQueueHref}?cliente=${encodeURIComponent(id)}` : leadQueueHref; }
export function leadOrigin({ source, gclid, fbclid }: { source: string | null; gclid: string | null; fbclid: string | null }) {
  return source || (gclid ? 'Google (ID de clique)' : fbclid ? 'Meta (ID de clique)' : 'Origem não informada');
}

export type LeadUpdate = {
  requestId: string; version: number; status: string; assignedUserId: string; nextAction: string; nextActionDate: string;
};
export type ContactInput = { requestId: string; version: number; channel: string; detail: string };
export type LeadChange = { kind: 'update'; input: LeadUpdate } | { kind: 'contact'; input: ContactInput };

export function parseLeadUpdate(input: LeadUpdate) {
  if (typeof input.status !== 'string' || !Object.hasOwn(leadStages, input.status)) throw new Error('Selecione uma etapa válida.');
  if (typeof input.assignedUserId !== 'string' || input.assignedUserId.length > 128) throw new Error('Selecione um responsável válido.');
  const status = input.status as LeadStage;
  const assignedUserId = input.assignedUserId || null;
  if (!openLeadStages.includes(status)) return { status, assignedUserId, nextAction: null, nextActionDate: null };
  if (typeof input.nextAction !== 'string' || input.nextAction.length > 240) throw new Error('A próxima ação deve ter até 240 caracteres.');
  const nextAction = input.nextAction.trim();
  if (!!nextAction !== !!input.nextActionDate) throw new Error('Informe a próxima ação e a data do retorno.');
  return { status, assignedUserId, nextAction: nextAction || null, nextActionDate: nextAction ? civilDate(input.nextActionDate) : null };
}

export function parseLeadContact(input: ContactInput) {
  if (typeof input.channel !== 'string' || !Object.hasOwn(contactChannels, input.channel)) throw new Error('Selecione o canal do contato.');
  if (typeof input.detail !== 'string' || !input.detail.trim() || input.detail.length > 2000) throw new Error('Descreva o contato em até 2.000 caracteres.');
  return { channel: input.channel as ContactChannel, detail: input.detail.trim() };
}
