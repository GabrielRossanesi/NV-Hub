'use client';

import { useState } from 'react';
import Button from './button';

export function useApprovalMedia(sources: string[], carousel: boolean) {
  const [attempt, setAttempt] = useState(0);
  const [states, setStates] = useState<Record<number, boolean>>({});
  function report(index: number, ok: boolean) {
    setStates(old => old[index] === ok ? old : { ...old, [index]: ok });
  }
  const failed = sources.length < (carousel ? 2 : 1) || sources.some((url, i) => !url || states[i] === false);
  const ready = !failed && sources.every((_, i) => states[i]);
  const notice = ready ? null : <div role="status" className="mb-3 space-y-2 text-sm text-foreground-secondary">
    {failed ? <><p>Mídia indisponível. A aprovação exige todas as peças. Tente novamente ou solicite ajustes.</p>
      <Button type="button" variant="outline" onClick={() => { setStates({}); setAttempt(n => n + 1); }}>Tentar carregar novamente</Button></>
      : <p>Confira {sources.length > 1 ? 'todas as mídias' : 'a mídia'} antes de aprovar.</p>}
  </div>;
  return { ready, notice, attempt, report };
}
