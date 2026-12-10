'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LoaderCircle } from 'lucide-react';
import { AuthPage } from '../../components/ui/auth-page';
import styles from '../../components/ui/auth-page.module.css';
import { AuthPasswordInput } from '../../components/ui/auth-password-input';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import { authClient, signIn, useSession } from '../../lib/auth-client';
import { isDatabaseDataMode } from '../../lib/data-mode';

export default function LoginPage() {
  const router = useRouter();

  const isDatabaseMode = isDatabaseDataMode;
  const { data: session, isPending } = useSession();

  const [email, setEmail] = useState(isDatabaseMode ? '' : 'ana.silva@powerponto.com.br');
  const [password, setPassword] = useState(isDatabaseMode ? '' : 'power123');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [challenge, setChallenge] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');

  useEffect(() => {
    if (isDatabaseMode && !isPending && session) {
      router.replace('/inicio');
    }
  }, [isDatabaseMode, isPending, router, session]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    if (isDatabaseMode) {
      try {
        const { data, error: authError } = challenge
          ? await (recovery ? authClient.twoFactor.verifyBackupCode({ code: code.trim() }) : authClient.twoFactor.verifyTotp({ code: code.trim() }))
          : await signIn.email({ email: email.trim(), password });

        if (authError) {
          setError(challenge ? 'Não foi possível verificar o código. Confira o código ou entre novamente.' : 'Não foi possível entrar. Verifique suas credenciais e tente novamente.');
          return;
        }

        if (data && 'twoFactorRedirect' in data && data.twoFactorRedirect) {
          setPassword('');
          setChallenge(true);
          return;
        }

        router.replace('/inicio');
        router.refresh();
      } catch {
        setError('Não foi possível entrar. Verifique suas credenciais e tente novamente.');
      } finally {
        setIsLoading(false);
      }
    } else {
      // Simulate authenticating for sandbox
      setTimeout(() => {
        if (email && password) {
          setIsLoading(false);
          router.push('/dashboard');
        } else {
          setIsLoading(false);
          setError('Preencha os campos de login para continuar.');
        }
      }, 1200);
    }
  };

  if (isDatabaseMode && (isPending || session)) {
    return (
      <AuthPage title="Entrar na plataforma" audience="Acesso à plataforma">
        <div className={styles.loading} role="status">
          <LoaderCircle size={20} className="motion-safe:animate-spin" aria-hidden="true" />
          Carregando NV Hub…
        </div>
      </AuthPage>
    );
  }

  const title = challenge ? 'Verificação em duas etapas' : 'Entrar na plataforma';
  const description = challenge
    ? recovery ? 'Digite um dos seus códigos de recuperação.' : 'Digite o código do seu aplicativo autenticador.'
    : 'Use seu e-mail corporativo para acessar o NV Hub.';

  return (
    <AuthPage title={title} description={description} audience="Acesso à plataforma">
      <form onSubmit={handleSubmit} className={`space-y-4 ${styles.form}`} aria-busy={isLoading}>
        {challenge ? (
          <>
            <Input label={recovery ? 'Código de recuperação' : 'Código do autenticador'} name="code"
              value={code} onChange={e => setCode(e.target.value)} autoComplete="one-time-code"
              inputMode={recovery ? 'text' : 'numeric'} maxLength={recovery ? 36 : 6}
              disabled={isLoading} required autoFocus />
            <button type="button" className={styles.textButton} disabled={isLoading}
              onClick={() => { setRecovery(!recovery); setCode(''); setError(''); }}>
              {recovery ? 'Usar aplicativo autenticador' : 'Usar código de recuperação'}
            </button>
          </>
        ) : (
          <>
            <Input label="E-mail" name="email" type="email" inputMode="email" autoComplete="username"
              value={email} onChange={e => setEmail(e.target.value)} disabled={isLoading} required />
            <AuthPasswordInput label="Senha" name="password" autoComplete="current-password"
              value={password} onChange={e => setPassword(e.target.value)} disabled={isLoading} required />
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={isLoading} aria-busy={isLoading}>
          {isLoading ? challenge ? 'Verificando…' : 'Entrando…' : challenge ? 'Verificar código' : 'Entrar'}
        </Button>
      </form>
      <p className={styles.footer}>Para recuperar sua senha, fale com o administrador da sua empresa.</p>
      {!isDatabaseMode && (
        <p className={styles.demo}>
          Ambiente demonstrativo<br />
          E-mail <code>ana.silva@powerponto.com.br</code><br />
          Senha <code>power123</code>
        </p>
      )}
    </AuthPage>
  );
}
