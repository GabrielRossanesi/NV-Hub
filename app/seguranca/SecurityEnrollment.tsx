'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Button from '../../components/ui/button';
import Card from '../../components/ui/card';
import Input from '../../components/ui/input';
import { authClient, signOut } from '../../lib/auth-client';

export default function SecurityEnrollment({ alreadyEnrolled }: { alreadyEnrolled: boolean }) {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; backupCodes: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signInAgain() {
    const result = await signOut();
    if (result.error) throw new Error();
    router.replace('/login');
    router.refresh();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (alreadyEnrolled) {
        await signInAgain();
      } else if (setup) {
        const result = await authClient.twoFactor.verifyTotp({ code });
        if (result.error) throw new Error();
        router.replace('/dashboard');
        router.refresh();
      } else {
        const result = await authClient.twoFactor.enable({ password, method: 'totp' });
        if (result.error || !result.data || !('totpURI' in result.data) || !result.data.totpURI || !result.data.backupCodes) throw new Error();
        const secret = new URL(result.data.totpURI).searchParams.get('secret');
        if (!secret) throw new Error();
        setSetup({ secret, backupCodes: result.data.backupCodes });
        setPassword('');
      }
    } catch {
      setError(setup ? 'Não foi possível confirmar o código. Confira o aplicativo autenticador e tente novamente.' : 'Não foi possível concluir a solicitação. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-8">
      <Card className="w-full max-w-lg p-6">
        <h1 className="mb-3 text-xl font-semibold">Verificação em duas etapas</h1>
        <form onSubmit={submit} className="space-y-4">
          {alreadyEnrolled ? (
            <p className="text-sm text-muted-foreground">Entre novamente e informe o código do seu autenticador para acessar a administração.</p>
          ) : setup ? (
            <>
              <p className="text-sm text-muted-foreground">Adicione uma conta baseada em tempo (TOTP) no seu autenticador e informe esta chave.</p>
              <code className="block select-all break-all rounded-md bg-muted p-3">{setup.secret}</code>
              <div className="space-y-2">
                <p className="text-sm font-medium">Guarde os códigos de recuperação em um local seguro.</p>
                <ul className="grid grid-cols-2 gap-1 rounded-md bg-muted p-3 font-mono text-xs">
                  {setup.backupCodes.map(backupCode => <li key={backupCode} className="select-all">{backupCode}</li>)}
                </ul>
              </div>
              <Input label="Código do autenticador" value={code} onChange={event => setCode(event.target.value)}
                autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required />
            </>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Configure um autenticador para proteger o acesso administrativo.</p>
              <Input type="password" label="Senha atual" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required />
            </>
          )}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <Button type="submit" isLoading={busy}>{alreadyEnrolled ? 'Entrar novamente' : setup ? 'Confirmar configuração' : 'Configurar autenticador'}</Button>
        </form>
      </Card>
    </main>
  );
}
