'use client';
/* Full document navigation clears client state when the workspace changes. */
/* eslint-disable @next/next/no-location-assign-relative-destination */
import { useState } from 'react';
import { stopCompanySupport } from '../../app/admin/context-actions';
import Button from '../ui/button';
export default function SupportBanner({ company, operator, writable }: { company: string; operator: string; writable: boolean }) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  return <aside aria-label="Visualização de suporte" className="shrink-0 border-b border-warning/25 bg-warning-subtle px-4 py-2 text-label text-foreground-secondary">
    <div className="flex flex-wrap items-center justify-between gap-2"><p><strong>Visualizando empresa: {company}</strong><span className="ml-2">{operator} · {writable ? 'Leitura e gravação' : 'Somente leitura'}</span></p><Button variant="outline" size="sm" disabled={busy} aria-busy={busy} onClick={() => { setBusy(true); setError(''); void stopCompanySupport().then(() => window.location.assign('/admin?suporte=encerrado')).catch(() => { setError('Não foi possível sair do suporte. Tente novamente.'); setBusy(false); }); }}>{busy ? 'Saindo…' : 'Sair da visualização'}</Button></div>
    {error && <p role="alert" className="mt-1 text-danger">{error}</p>}
  </aside>;
}
