import { CalendarDays, Globe, Play, Send, Store } from 'lucide-react';
import { publicationChannels, type PublicationChannel } from '../../lib/publication-media';
import type { Client } from '../../types';

export const publicationStatusTabs = [
  ['all', 'Todas'], ['awaiting_approval', 'Aguardando aprovação'], ['approved', 'Aprovadas'],
  ['changes_requested', 'Ajustes solicitados'], ['archived', 'Arquivadas'],
] as const;

export function ChannelIcon({ channel }: { channel: string }) {
  const generic = { className: 'size-4', 'aria-hidden': true as const };
  const svg = { className: 'size-4', viewBox: '0 0 24 24', 'aria-hidden': true as const };
  switch (channel) {
    case 'instagram':
      return <svg {...svg} className="size-4 text-pink-600 dark:text-pink-400" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><path d="M17 7h.01" strokeLinecap="round" />
      </svg>;
    case 'facebook':
      return <svg {...svg} className="size-4 text-blue-600 dark:text-blue-400" fill="currentColor"><path d="M14 21v-8h3l.5-4H14V7c0-1 .4-2 2-2h2V2h-3c-3 0-5 2-5 5v2H7v4h3v8z" /></svg>;
    case 'linkedin':
      return <svg {...svg} className="size-4 text-sky-700 dark:text-sky-400" fill="currentColor"><circle cx="5" cy="5" r="2" /><path d="M3 9h4v12H3zm7 0h4v2c1-1.5 2.4-2 4-2 3 0 4 2 4 5v7h-4v-6c0-2-.6-3-2-3s-2 1-2 3v6h-4z" /></svg>;
    case 'tiktok':
      return <svg {...svg} fill="currentColor"><path d="M14 2h3c.3 3 1.8 4.7 5 5v3c-1.9 0-3.6-.5-5-1.6V16a6 6 0 1 1-6-6h1v3h-1a3 3 0 1 0 3 3z" /></svg>;
    case 'google_business': return <Store {...generic} className="size-4 text-blue-600 dark:text-blue-400" />;
    case 'youtube_shorts': return <Play {...generic} className="size-4 text-red-600 dark:text-red-400" fill="currentColor" />;
    case 'x':
      return <svg {...svg} fill="currentColor"><path d="M3 3h5.1l4.8 6.6L18.5 3h2.4l-6.8 8.1L21 21h-5.1l-5.2-7.3L4.6 21H2.2l7.4-8.8L3 3zm3.3 1.7 10.5 14.6h1.9L8.2 4.7z" /></svg>;
    case 'other': return <Globe {...generic} />;
    default: return <Send {...generic} />;
  }
}

export function channelName(channel: string) {
  return publicationChannels[channel as PublicationChannel] ?? channel;
}

export function ClientMark({ client, name }: { client?: Pick<Client, 'logoUrl'>; name: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  return <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border border-border bg-surface-subtle text-xs font-semibold text-foreground-secondary">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {client?.logoUrl ? <img className="size-full object-contain" src={client.logoUrl} alt="" referrerPolicy="no-referrer" /> : initials || '–'}
  </span>;
}

export function PlannerLink({ href }: { href: string }) {
  return <a href={href} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-border px-3 text-sm font-semibold text-foreground-secondary transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-primary">
    <CalendarDays className="size-4" aria-hidden="true" /> Planner
  </a>;
}
