'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, ShieldCheck, Mail, LockKeyhole, Users, CheckSquare, Megaphone } from 'lucide-react';
import { LogoHorizontal, LogoIcon } from '../../components/ui/logo';
import styles from './login.module.css';
import { authClient, signIn, useSession } from '../../lib/auth-client';
import { isDatabaseDataMode } from '../../lib/data-mode';

export default function LoginPage() {
  const router = useRouter();

  const isDatabaseMode = isDatabaseDataMode;
  const { data: session, isPending } = useSession();

  const [email, setEmail] = useState(isDatabaseMode ? '' : 'ana.silva@powerponto.com.br');
  const [password, setPassword] = useState(isDatabaseMode ? '' : 'power123');
  const [showPassword, setShowPassword] = useState(false);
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
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 px-4 bg-gradient-to-b from-background via-card/10 to-background" role="status" aria-label="Carregando NV Hub">
        <LogoIcon size="lg" />
        <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-primary" aria-hidden="true" />
      </div>
    );
  }

  return (
    <main className={styles.page}>
      <section className={styles.brandPanel} aria-label="NV Hub">
        <div className={styles.brandContent}><LogoHorizontal size="lg" theme="dark" /></div>
        <div className={styles.brandContent}>
          <p className={styles.eyebrow}>Operação conectada</p>
          <h1 className={styles.headline}>Sua equipe alinhada.<br />Operação sob controle.</h1>
          <p className={styles.intro}>Clientes, tarefas e publicações reunidos em um só lugar para acompanhar o trabalho da sua equipe.</p>
        </div>
        <div className={`${styles.modules} ${styles.brandContent}`} aria-label="Recursos da plataforma">
          <div className={styles.module}><Users size={20} /><div><strong>Clientes e equipe</strong><span>Relacionamentos e responsabilidades organizados.</span></div></div>
          <div className={styles.module}><CheckSquare size={20} /><div><strong>Tarefas</strong><span>Prioridades e entregas no mesmo fluxo.</span></div></div>
          <div className={styles.module}><Megaphone size={20} /><div><strong>Publicações</strong><span>Conteúdos e aprovações acompanhados de perto.</span></div></div>
        </div>
      </section>
      <section className={styles.formPanel} aria-label="Acesso à plataforma">
        <div className={styles.formContent}>
          <div className={styles.mobileBrand}><LogoHorizontal size="lg" theme="light" /></div>
          <header>
            <p className={styles.formEyebrow}>Acesso à plataforma</p>
            <h2 className={styles.title}>{challenge ? 'Verificação em duas etapas.' : 'Bem-vindo de volta.'}</h2>
            <p className={styles.description}>{challenge ? 'Use seu aplicativo autenticador ou um código de recuperação para continuar.' : 'Entre com seu e-mail corporativo para continuar sua operação.'}</p>
          </header>
          <form onSubmit={handleSubmit} className={styles.form} aria-busy={isLoading}>
            {challenge ? (
              <>
                <label className={styles.label}>
                  {recovery ? 'Código de recuperação' : 'Código do autenticador'}
                  <span className={styles.field}>
                    <ShieldCheck className={styles.fieldIcon} aria-hidden="true" />
                    <input className={styles.input} value={code} onChange={e => setCode(e.target.value)} autoComplete="one-time-code" inputMode={recovery ? 'text' : 'numeric'} maxLength={recovery ? 36 : 6} disabled={isLoading} required autoFocus />
                  </span>
                </label>
                <button type="button" className={styles.textButton} disabled={isLoading} onClick={() => { setRecovery(!recovery); setCode(''); setError(''); }}>
                  {recovery ? 'Usar aplicativo autenticador' : 'Usar código de recuperação'}
                </button>
              </>
            ) : (
              <>
                <label className={styles.label}>E-mail
                  <span className={styles.field}>
                    <Mail className={styles.fieldIcon} aria-hidden="true" />
                    <input className={styles.input} type="email" inputMode="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} placeholder="voce@empresa.com.br" disabled={isLoading} required />
                  </span>
                </label>
                <label className={styles.label}>Senha
                  <span className={styles.field}>
                    <LockKeyhole className={styles.fieldIcon} aria-hidden="true" />
                    <input className={styles.input} type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Digite sua senha" disabled={isLoading} required />
                    <button type="button" className={styles.toggle} aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>
                      {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </span>
                </label>
              </>
            )}
            {error && <p role="alert" className={styles.error}>{error}</p>}
            <button type="submit" className={styles.submit} disabled={isLoading}>
              {isLoading ? challenge ? 'Verificando…' : 'Entrando…' : challenge ? 'Verificar código' : 'Entrar'}
            </button>
          </form>
          <div className={styles.footer}><ShieldCheck size={18} aria-hidden="true" /><p>Seu acesso é individual e liberado pelo administrador da sua empresa. Para recuperar a senha, fale com o responsável pela sua equipe.</p></div>
          {!isDatabaseMode && <p className={styles.demo}>Ambiente demonstrativo<br />E-mail: <code>ana.silva@powerponto.com.br</code><br />Senha: <code>power123</code></p>}
        </div>
      </section>
    </main>
  );
}
