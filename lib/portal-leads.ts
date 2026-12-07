import { civilDate } from './civil-date';
import type { LeadStage } from './lead-follow-up';
import { portalText } from './portal-policy';

export const commercialStages = {
  new: { label: 'Novo lead', status: 'new' },
  queued: { label: 'Aguardando atendimento', status: 'new' },
  working: { label: 'Em atendimento', status: 'in_progress' },
  waiting: { label: 'Aguardando retorno', status: 'in_progress' },
  qualified: { label: 'Qualificado', status: 'qualified' },
  proposal: { label: 'Proposta enviada', status: 'qualified' },
  won: { label: 'Convertido', status: 'won' },
  lost: { label: 'Perdido', status: 'lost' },
  disqualified: { label: 'Lead desqualificado', status: 'lost' },
} satisfies Record<string, { label: string; status: LeadStage }>;
export type CommercialStage = keyof typeof commercialStages;
export const commercialStageKeys = Object.keys(commercialStages) as CommercialStage[];
export const leadQuality = {
  qualified: 'Qualificado', disqualified: 'Desqualificado', duplicate: 'Duplicado', outside_region: 'Fora da região', invalid_contact: 'Contato inválido',
} as const;
const defaultStage = { new: 'new', in_progress: 'working', qualified: 'qualified', won: 'won', lost: 'lost' } as const;

export function resolveCommercialStage(lead: { status: string; portalStage: string | null }) {
  if (lead.portalStage && Object.hasOwn(commercialStages, lead.portalStage)) {
    const stage = lead.portalStage as CommercialStage;
    if (commercialStages[stage].status === lead.status) return stage;
  }
  return Object.hasOwn(defaultStage, lead.status) ? defaultStage[lead.status as LeadStage] : 'new';
}

export function getStageLabels(value: unknown) {
  const custom = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return Object.fromEntries(commercialStageKeys.map(key => [key, typeof custom[key] === 'string' && custom[key].trim() ? custom[key] : commercialStages[key].label])) as Record<CommercialStage, string>;
}

export function parseCommercialChange(form: FormData) {
  const portalStage = portalText(form.get('stage'), 40) as CommercialStage;
  if (!Object.hasOwn(commercialStages, portalStage)) throw new Error('Selecione uma etapa válida.');
  const status = commercialStages[portalStage].status;
  const quality = portalText(form.get('quality') ?? '', 40);
  if (quality && !Object.hasOwn(leadQuality, quality)) throw new Error('Selecione uma classificação válida.');
  const lossReason = status === 'lost' ? portalText(form.get('lossReason') ?? '', 240) || null : null;
  const value = status === 'won' ? portalText(form.get('saleValue') ?? '', 16) : '';
  if (value && !/^\d{1,10}(?:[.,]\d{1,2})?$/.test(value)) throw new Error('Informe um valor de venda válido.');
  const contact = form.get('contact') === 'on';
  const note = portalText(form.get('note') ?? '', 2000);
  const closed = status === 'won' || status === 'lost';
  const date = closed ? '' : portalText(form.get('nextDate') ?? '', 10);
  const nextAction = closed ? '' : portalText(form.get('nextAction') ?? '', 240);
  if (!!date !== !!nextAction) throw new Error('Preencha a data e a descrição do próximo contato.');
  return { data: { portalStage, status, quality: quality || null, lossReason, saleValue: value ? value.replace(',', '.') : null,
    nextActionDate: date ? civilDate(date) : null, nextAction: nextAction || null }, contact, note };
}
