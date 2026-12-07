import Link from 'next/link';
import { formatDateBR } from '../../lib/date';
import { periodChoices, type portalPeriod } from '../../lib/portal-period';

export function PortalTitle({ title, children }: { title: string; children?: React.ReactNode }) {
  return <header className="portal-overview-title flex flex-wrap items-center justify-between gap-3 rounded-r-lg px-4 py-4 sm:px-5"><h1 className="min-w-0 break-words text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>{children}</header>;
}

export function PortalEmpty({ children }: { children: React.ReactNode }) {
  return <p className="portal-card text-sm text-foreground-muted">{children}</p>;
}

export function PeriodFilter({ value, children }: { value: ReturnType<typeof portalPeriod>; children?: React.ReactNode }) {
  return <form className="portal-card portal-no-print flex flex-wrap items-end gap-3" method="get">
    <label className="grid gap-1 text-sm font-medium">Período<select name="period" defaultValue={value.preset} className="min-h-10 rounded border border-input bg-surface px-2">
      {Object.entries(periodChoices).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    <label className="grid gap-1 text-sm font-medium">Início personalizado<input className="min-h-10 rounded border border-input bg-surface px-2" name="from" type="date" defaultValue={value.start} /></label>
    <label className="grid gap-1 text-sm font-medium">Fim personalizado<input className="min-h-10 rounded border border-input bg-surface px-2" name="to" type="date" defaultValue={value.end} /></label>
    {children}<button className="min-h-10 rounded bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary-hover">Aplicar</button>
  </form>;
}

export function PortalPager({ base, page, more, query }: { base: string; page: number; more: boolean; query: Record<string, string | string[] | undefined> }) {
  function href(next: number) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (typeof value === 'string') params.set(key, value);
    params.set('page', String(next));
    return `${base}?${params.toString()}`;
  }
  return page > 1 || more ? <nav aria-label="Paginação" className="flex items-center gap-4 text-sm">
    {page > 1 && <Link prefetch={false} className="font-semibold text-primary hover:underline" href={href(page - 1)}>Anterior</Link>}
    <span className="text-foreground-muted">Página {page}</span>
    {more && <Link prefetch={false} className="font-semibold text-primary hover:underline" href={href(page + 1)}>Próxima</Link>}
  </nav> : null;
}

export function Metric({ title, value, help, previous }: { title: string; value: string | number | null; help?: string; previous?: number }) {
  const delta = typeof value === 'number' && !!previous ? (value - previous) / previous : null;
  return <div className="min-w-0 border-t border-border py-3 sm:border-t-0 sm:border-l sm:px-4">
    <dt className="text-sm text-foreground-muted" title={help}>{title}{help && <span className="sr-only">. {help}</span>}</dt>
    <dd className="break-words text-2xl font-semibold tracking-tight tabular-nums">{value ?? '—'}</dd>
    {delta !== null && <dd className="text-xs text-foreground-muted">{delta > 0 ? '+' : ''}{new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 0 }).format(delta)} ante o período anterior</dd>}
  </div>;
}

export function DateRange({ start, end }: { start: string; end: string }) {
  return <p className="text-sm text-foreground-muted">{formatDateBR(start)} a {formatDateBR(end)}</p>;
}
