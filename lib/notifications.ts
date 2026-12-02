'use client';

import { toast } from 'sonner';

const durations = { success: 3500, info: 4500, warning: 7000, error: 7000 } as const;
type Kind = keyof typeof durations;
type Options = { description?: string; persistent?: boolean; withinDialog?: boolean };
export const visibleNotifications = 3;
const dialogScopes = new Set<string>();

export function notificationMessage(value: unknown, fallback = 'Não foi possível concluir. Tente novamente.') {
  const message = value instanceof Error ? value.message : typeof value === 'string' ? value : '';
  if (!message || /Minified React error|Server Components render|PrismaClient|postgres(?:ql)?:\/\/|\bat .+\(.+:\d+:\d+\)/i.test(message)) return fallback;
  return message.slice(0, 500);
}

export function registerNotificationDialog(id: string) {
  dialogScopes.add(id);
  return () => {
    dialogScopes.delete(id);
    for (const item of toast.getToasts()) if ('toasterId' in item && item.toasterId === id) toast.dismiss(item.id);
  };
}

function show(kind: Kind, title: string, options: Options = {}) {
  const message = kind === 'error' ? notificationMessage(title) : title;
  const toasterId = (options.withinDialog ?? kind === 'error') ? [...dialogScopes].at(-1) : undefined;
  const id = JSON.stringify([toasterId, kind, message, options.description]);
  const active = toast.getToasts();
  if (active.some(item => item.id === id)) return;
  const timed = active.filter(item => !('dismiss' in item) && ('toasterId' in item ? item.toasterId : undefined) === toasterId && (!('duration' in item) || item.duration !== Infinity));
  if (timed.length >= visibleNotifications) toast.dismiss(timed[0].id);
  toast[kind](message, { id, toasterId, description: options.description, duration: options.persistent ? Infinity : durations[kind] });
}

export const notify = {
  success: (title: string, options?: Options) => show('success', title, options),
  info: (title: string, options?: Options) => show('info', title, options),
  warning: (title: string, options?: Options) => show('warning', title, options),
  error: (title: string, options?: Options) => show('error', title, options),
  saving: () => {
    const toasterId = [...dialogScopes].at(-1);
    let id: ReturnType<typeof toast.loading> | undefined;
    const timer = window.setTimeout(() => {
      if (toasterId && !dialogScopes.has(toasterId)) return;
      id = toast.loading('Salvando…', { toasterId, dismissible: false, duration: Infinity });
    }, 200);
    return () => { window.clearTimeout(timer); if (id !== undefined) toast.dismiss(id); };
  },
};
