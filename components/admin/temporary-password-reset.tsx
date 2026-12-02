'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { generateUserTemporaryPassword } from '../../app/admin/actions';
import Button from '../ui/button';
import Input from '../ui/input';

export default function TemporaryPasswordReset({ userId, organizationId, restriction, busy, onBusyChange }: {
  userId: string; organizationId?: string; restriction: string | null; busy: boolean; onBusyChange: (value: boolean) => void;
}) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function generate() {
    if (busy || !window.confirm('Gerar uma senha temporária e encerrar todas as sessões desta pessoa? Ela deverá escolher uma nova senha no próximo acesso.')) return;
    onBusyChange(true);
    setError('');
    try {
      const result = await generateUserTemporaryPassword(userId, organizationId);
      setPassword(result.password);
      setCopied(false);
      router.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Não foi possível gerar a senha temporária.');
    } finally {
      onBusyChange(false);
    }
  }

  return <section className="space-y-3 border-t border-border pt-4" aria-label="Senha temporária">
    <h3 className="text-sm font-semibold">Redefinir senha</h3>
    {restriction ? <p className="text-sm text-foreground-muted">{restriction}</p> : <>
      <p className="text-sm text-foreground-muted">Gera uma senha aleatória e encerra as sessões desta pessoa. No próximo acesso, ela deverá escolher uma nova senha.</p>
      {password ? <>
        <p role="status" className="text-sm text-success">Senha temporária gerada. Copie e compartilhe com a pessoa por um canal seguro antes de fechar esta ficha.</p>
        <Input label="Senha temporária gerada" value={password} readOnly autoComplete="off" spellCheck={false} className="font-mono" onFocus={event => event.target.select()} />
        <Button variant="outline" onClick={async () => {
          try { await navigator.clipboard.writeText(password); setCopied(true); setError(''); }
          catch { setError('Selecione a senha no campo acima e copie manualmente.'); }
        }}>{copied ? 'Senha copiada' : 'Copiar senha'}</Button>
      </> : <Button variant="outline" disabled={busy} isLoading={busy} onClick={() => void generate()}>Gerar senha temporária</Button>}
    </>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </section>;
}
