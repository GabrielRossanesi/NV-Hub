export type Options = {
  visible: string[];
  editable: string[];
  target: string;
  tasks: boolean;
  publications: boolean;
  reschedule: boolean;
};
export const defaults: Options = {
  visible: [],
  editable: [],
  target: '',
  tasks: false,
  publications: false,
  reschedule: false,
};
export type Source = { id: string; name: string; role: string; zone: string; primary?: boolean };
export type Draft = {
  title: string;
  description: string;
  start: string;
  end: string;
  allDay: boolean;
  zone: string;
  calendar: string;
};
export type Appointment = Draft & {
  id: string;
  etag: string;
  link: string;
  meet: string;
  writable: boolean;
  recurring: boolean;
  busy: boolean;
  taskId?: string;
};
export type CalendarView = {
  email: string;
  sources: Source[];
  canWrite: boolean;
  canPublish: boolean;
  editScope: boolean;
  mirrorScope: boolean;
  options: Options;
  revision: number;
  status: string;
  syncedAt: string;
  conflicts: number;
};
export type CalendarCommand =
  | { kind: 'read' | 'sync' | 'disconnect' }
  | { kind: 'configure'; options: Options; revision: number }
  | { kind: 'connect'; level: 'read' | 'edit' | 'mirror' }
  | { kind: 'save'; draft: Draft; id?: string; etag?: string; intent: string }
  | { kind: 'remove'; id: string; etag: string }
  | { kind: 'link'; id: string; etag: string; title: string }
  | { kind: 'resolve'; revision: number };
export type Reply = { status: string; view?: CalendarView; url?: string; taskId?: string };
export const messages: Record<string, string> = {
  disabled: 'A conexão com o Google ainda não foi configurada.',
  disconnected: 'Nenhuma conta conectada.',
  denied: 'Sem permissão. Confira o plano e os acessos desta empresa e da agenda.',
  expired: 'A conexão expirou. Reconecte a conta Google.',
  failed: 'Não foi possível sincronizar. Tente novamente.',
  conflict: 'Há alterações simultâneas. Atualize a agenda e revise antes de continuar.',
  syncing: 'Sincronização em andamento. Consulte novamente em instantes.',
  pending: 'Sincronização pendente.',
  partial: 'Há mais itens. Sincronize novamente para continuar.',
  ready: 'Agenda atualizada.',
  invalid: 'Confira o título, a agenda, o fuso e o intervalo de datas.',
  mismatch: 'Use a mesma conta Google ou desconecte a anterior primeiro.',
  revoke: 'Desconectado do NV Hub. Remova também o acesso nas permissões da sua Conta Google.',
};
export const editableRole = (role: string) => role === 'owner' || role === 'writer';
