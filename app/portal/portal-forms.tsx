'use client';

import { useWriteIntent } from '../../hooks/useWriteIntent';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { AuthPage } from '../../components/ui/auth-page';
import { AuthPasswordInput } from '../../components/ui/auth-password-input';
import styles from '../../components/ui/auth-page.module.css';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import { authClient, signIn, signOut } from '../../lib/auth-client';
import { maxPasswordLength, portalMinPasswordLength } from '../../lib/password-policy';
import { acceptPortalInvite, checkPortalResetLink, requestPortalPassword, resetPortalPassword } from './identity-actions';
import { portalVisit } from './customer-actions';

type ActionResult = { success: true } | { success: false; error?: string };

export function PortalForm({ action, children, submit = 'Salvar', onSuccess, className = '' }: { action: (form: FormData) => Promise<ActionResult>; children: React.ReactNode; submit?: string; onSuccess?: string; className?: string }) {
  const intent = useWriteIntent();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string }>();
  const router = useRouter();
  return <form className={`space-y-4 ${className}`} onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    form.set('intent', intent.key());
    setBusy(true); setFeedback(undefined);
    try {
      const result = await action(form);
      setFeedback(result.success ? { ok: true, text: onSuccess ?? 'Alterações salvas.' } : { ok: false, text: result.error || 'Tente novamente.' });
      if (result.success) { intent.reset(); router.refresh(); }
    } catch { setFeedback({ ok: false, text: 'Não foi possível concluir. Tente novamente.' }); }
    finally { setBusy(false); }
  }}><fieldset disabled={busy} aria-busy={busy} className="min-w-0 space-y-4">{busy && <span role="status">Enviando…</span>}{children}{submit && <Button type="submit" isLoading={busy}>{submit}</Button>}</fieldset>
    {feedback && <p role={feedback.ok ? 'status' : 'alert'} className={feedback.ok ? 'text-sm text-success' : 'text-sm text-danger'}>{feedback.text}</p>}
  </form>;
}

function PortalNewPasswordFields() {
  return <>
    <div>
      <AuthPasswordInput label="Nova senha" name="password" autoComplete="new-password" required minLength={portalMinPasswordLength}
        maxLength={maxPasswordLength} aria-describedby="portal-password-hint" />
      <p id="portal-password-hint" className={styles.hint}>Mínimo de {portalMinPasswordLength} caracteres.</p>
    </div>
    <AuthPasswordInput label="Confirme a senha" name="confirm" visibilityLabel="confirmação da senha" autoComplete="new-password" required />
  </>;
}

export function PortalAuthForm({ mode }: { mode: 'login' | 'invite' | 'recovery' }) {
  const router = useRouter();
  const [done, setDone] = useState(false);
  const [mfa, setMfa] = useState(false);
  const session = authClient.useSession();
  const signedIn = !!session.data;
  const needsNewPassword = mode === 'invite' && !signedIn;
  if (done) return <div className={styles.result}>
    <div role="status" className={styles.success}>
      <CheckCircle2 size={20} aria-hidden="true" />
      <p>{mode === 'recovery' ? 'Se houver uma conta do portal com esse e-mail, você receberá o link.' : 'Convite aceito.'}</p>
    </div>
    <Link href={mode === 'invite' && signedIn ? '/portal/area' : '/portal/entrar'} className={styles.continue}>
      {mode === 'invite' && signedIn ? 'Abrir portal' : 'Entrar no portal'}
    </Link>
  </div>;
  return <><PortalForm className={styles.form} submit={mfa ? 'Verificar código' : { login: 'Entrar', invite: signedIn ? 'Aceitar convite' : 'Criar conta', recovery: 'Enviar link' }[mode]}
    action={async form => {
      if (mode === 'recovery') { const result = await requestPortalPassword(form); if (result.success) setDone(true); return result; }
      if (mode === 'invite') {
        const token = window.location.hash.slice(1);
        if (!token) return { success: false, error: 'Abra o link completo recebido da equipe ou por e-mail.' };
        const name = String(form.get('name') ?? ''), password = String(form.get('password') ?? '');
        if (needsNewPassword && password !== form.get('confirm')) return { success: false, error: 'As senhas precisam ser iguais.' };
        const result = await acceptPortalInvite({ token, name, password });
        if (result.success) { history.replaceState(null, '', location.pathname); setDone(true); }
        return result;
      }
      const result = mfa ? await authClient.twoFactor.verifyTotp({ code: String(form.get('code')) })
        : await signIn.email({ email: String(form.get('email')).trim().toLowerCase(), password: String(form.get('password')) });
      if (result.error) return { success: false, error: mfa ? 'Não foi possível verificar esse código.' : 'Não foi possível entrar. Confira seus dados.' };
      if (result.data && 'twoFactorRedirect' in result.data && result.data.twoFactorRedirect) { setMfa(true); return { success: true }; }
      router.replace('/portal/area');
      return { success: true };
    }}>
    {mfa ? <Input label="Código do autenticador" name="code" autoComplete="one-time-code" inputMode="numeric" required /> : <>
      {(mode === 'login' || mode === 'recovery') && <Input label="E-mail" name="email" type="email" maxLength={254} autoComplete="username" required />}
      {mode === 'invite' && signedIn && <p className="text-sm">Conta atual: {session.data?.user.email}. <PortalSignOut /></p>}
      {mode === 'invite' && !signedIn && <Input label="Nome completo" name="name" maxLength={160} autoComplete="name" required />}
      {mode === 'login' && <AuthPasswordInput label="Senha" name="password" autoComplete="current-password" required />}
      {needsNewPassword && <PortalNewPasswordFields />}
    </>}
  </PortalForm>
  <nav className={styles.links} aria-label="Acesso ao portal">
    {mode !== 'login' && <Link href="/portal/entrar"><ArrowLeft size={16} aria-hidden="true" /> Voltar ao login</Link>}
    {mode === 'login' && <Link href="/portal/recuperar">Esqueci minha senha</Link>}
  </nav></>;
}

export function PortalResetPage() {
  const [status, setStatus] = useState<'checking' | 'ready' | 'invalid' | 'unavailable' | 'done'>('checking');

  useEffect(() => {
    let revision = 0;
    let expiryTimer: number | undefined;
    async function check() {
      const current = ++revision;
      window.clearTimeout(expiryTimer);
      const result = await checkPortalResetLink(location.hash.slice(1)).catch(() => ({ status: 'unavailable' } as const));
      if (current !== revision) return;
      setStatus(result.status);
      if (result.status === 'ready') {
        expiryTimer = window.setTimeout(() => setStatus(value => value === 'ready' ? 'invalid' : value), result.expiresIn);
      }
    }
    function onHashChange() {
      setStatus('checking');
      void check();
    }
    void check();
    window.addEventListener('hashchange', onHashChange);
    return () => {
      revision++;
      window.clearTimeout(expiryTimer);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  return <AuthPage audience="Portal do cliente" title="Redefinir senha"
    description={status === 'ready' ? 'Crie uma nova senha para acessar sua conta.' : undefined}>
    {status === 'checking' && <p role="status" className={styles.loading}>Validando o link…</p>}
    {status === 'invalid' && <div className={styles.result}>
      <p role="alert" className={styles.linkError}>Este link é inválido ou expirou.</p>
      <Link href="/portal/recuperar" className={styles.continue}>Solicitar novo link</Link>
    </div>}
    {status === 'unavailable' && <div className={styles.result}>
      <p role="alert" className={styles.linkError}>Não foi possível verificar o link. Tente novamente.</p>
      <button type="button" className={styles.continue} onClick={() => location.reload()}>Tentar novamente</button>
    </div>}
    {status === 'done' && <div className={styles.result}>
      <div role="status" className={styles.success}><CheckCircle2 size={20} aria-hidden="true" /><p>Senha redefinida.</p></div>
      <Link href="/portal/entrar" className={styles.continue}>Entrar no portal</Link>
    </div>}
    {status === 'ready' && <PortalForm className={styles.form} submit="Salvar senha" action={async form => {
      const password = String(form.get('password') ?? '');
      if (password !== form.get('confirm')) return { success: false, error: 'As senhas precisam ser iguais.' };
      const result = await resetPortalPassword(location.hash.slice(1), password);
      if (result.success) {
        history.replaceState(null, '', location.pathname);
        setStatus('done');
      } else if ('invalidLink' in result) {
        setStatus('invalid');
      }
      return result;
    }}><PortalNewPasswordFields /></PortalForm>}
    {(status === 'ready' || status === 'invalid') && <nav className={styles.links} aria-label="Acesso ao portal">
      <Link href="/portal/entrar"><ArrowLeft size={16} aria-hidden="true" /> Voltar ao login</Link>
      {status === 'ready' && <Link href="/portal/recuperar">Solicitar novo link</Link>}
    </nav>}
  </AuthPage>;
}

export function PortalSignOut() {
  const [error, setError] = useState(false);
  const router = useRouter();
  return <><button type="button" className="text-sm font-semibold text-primary underline-offset-4 hover:underline" onClick={async () => {
    try { const result = await signOut(); if (result.error) { setError(true); return; } router.replace('/portal/entrar'); router.refresh(); }
    catch { setError(true); }
  }}>Sair</button>{error && <span role="alert" className="ml-2 text-sm text-danger">Tente sair novamente.</span>}</>;
}

export function PortalVisit({ id }: { id: string }) {
  const sent = useRef(false);
  useEffect(() => { if (!sent.current) { sent.current = true; void portalVisit(id); } }, [id]);
  return null;
}

export function PrintReport() {
  return <Button variant="outline" className="portal-no-print" onClick={() => window.print()}>Imprimir ou salvar PDF</Button>;
}
