'use client';

import { useState } from 'react';
import { formatDateBR } from '../../lib/date';

export default function PortalChart({ title, data, format = 'number' }: { title: string; data: { day: string; count: number }[]; format?: 'number' | 'BRL' }) {
  const [index, setIndex] = useState(data.length - 1);
  const selected = Math.min(index, data.length - 1);
  const current = data[selected];
  if (!current) return null;
  const max = Math.max(1, ...data.map(point => point.count));
  const number = (value: number) => new Intl.NumberFormat('pt-BR', format === 'BRL' ? { style: 'currency', currency: 'BRL' } : {}).format(value);
  return <section className="portal-card space-y-3"><div className="flex flex-wrap items-baseline justify-between gap-3"><h2 className="font-semibold">{title}</h2>
    <output className="text-sm font-medium" aria-live="polite">{formatDateBR(current.day)} · {number(current.count)}</output></div>
    <div className="flex h-24 items-end gap-px border-b border-border" aria-hidden="true">
      {data.map((point, i) => <span key={point.day} className={`min-w-0 flex-1 rounded-t-sm ${selected === i ? 'bg-primary' : 'bg-[var(--portal-secondary)]'}`} style={{ height: `${point.count / max * 100}%` }} />)}
    </div>
    {data.length > 1 && <label className="block text-xs text-foreground-muted">Data selecionada<input className="portal-chart block" type="range" min={0} max={data.length - 1} value={selected}
      aria-valuetext={`${formatDateBR(current.day)}, ${number(current.count)}`} onChange={event => setIndex(Number(event.target.value))} /></label>}
  </section>;
}
