'use client';

import { ArrowLeft, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import { authClient, signIn, signOut } from '../../lib/auth-client';
import { maxPasswordLength, portalMinPasswordLength } from '../../lib/password-policy';
import { acceptPortalInvite, requestPortalPassword, resetPortalPassword } from './identity-actions';
import { portalVisit } from './customer-actions';
import styles from './portal-auth.module.css';

type ActionResult = { success: true } | { success: false; error?: string };

export function PortalForm({ action, children, submit = 'Salvar', onSuccess, className = '' }: { action: (form: FormData) => Promise<ActionResult>; children: React.ReactNode; submit?: string; onSuccess?: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string }>();
  const router = useRouter();
  return <form className={`space-y-4 ${className}`} onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    setBusy(true); setFeedback(undefined);
    try {
      const result = await action(form);
      setFeedback(result.success ? { ok: true, text: onSuccess ?? 'Alterações salvas.' } : { ok: false, text: result.error || 'Tente novamente.' });
      if (result.success) router.refresh();
    } catch { setFeedback({ ok: false, text: 'Não foi possível concluir. Tente novamente.' }); }
    finally { setBusy(false); }
  }}><fieldset disabled={busy} className="space-y-4">{children}{submit && <Button type="submit" isLoading={busy}>{submit}</Button>}</fieldset>
    {feedback && <p role={feedback.ok ? 'status' : 'alert'} className={feedback.ok ? 'text-sm text-success' : 'text-sm text-danger'}>{feedback.text}</p>}
  </form>;
}

function PortalPasswordInput({ label, name, autoComplete, isNew = false }: {
  label: string; name: string; autoComplete: string; isNew?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const passwordLabel = name === 'confirm' ? 'confirmação da senha' : label.toLowerCase();

  return (
    <div className={styles.passwordField}>
      <Input label={label} name={name} type={visible ? 'text' : 'password'} autoComplete={autoComplete} required
        minLength={isNew ? portalMinPasswordLength : undefined} maxLength={isNew ? maxPasswordLength : undefined}
        aria-describedby={isNew ? 'portal-password-hint' : undefined} />
      <button type="button" className={styles.reveal} aria-label={`${visible ? 'Ocultar' : 'Mostrar'} ${passwordLabel}`}
        onClick={() => setVisible(value => !value)}>
        {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
      </button>
    </div>
  );
}

export function PortalAuthForm({ mode }: { mode: 'login' | 'invite' | 'recovery' | 'reset' }) {
  const router = useRouter();
  const [done, setDone] = useState(false);
  const [mfa, setMfa] = useState(false);
  const session = authClient.useSession();
  const signedIn = !!session.data;
  const needsNewPassword = mode === 'reset' || mode === 'invite' && !signedIn;
  if (done) return <div className={styles.result}>
    <div role="status" className={styles.success}>
      <CheckCircle2 size={20} aria-hidden="true" />
      <p>{mode === 'recovery' ? 'Se houver uma conta do portal com esse e-mail, você receberá o link.' : mode === 'invite' ? 'Convite aceito.' : 'Senha redefinida.'}</p>
    </div>
    <Link href={mode === 'invite' && signedIn ? '/portal/area' : '/portal/entrar'} className={styles.continue}>
      {mode === 'invite' && signedIn ? 'Abrir portal' : 'Entrar no portal'}
    </Link>
  </div>;
  return <><PortalForm className={styles.form} submit={mfa ? 'Verificar código' : { login: 'Entrar', invite: signedIn ? 'Aceitar convite' : 'Criar conta', recovery: 'Enviar link', reset: 'Salvar senha' }[mode]}
    action={async form => {
      if (mode === 'recovery') { const result = await requestPortalPassword(form); if (result.success) setDone(true); return result; }
      if (mode === 'invite' || mode === 'reset') {
        const token = window.location.hash.slice(1);
        if (!token) return { success: false, error: 'Abra o link completo recebido da equipe ou por e-mail.' };
        const name = String(form.get('name') ?? ''), password = String(form.get('password') ?? '');
        if (needsNewPassword && password !== form.get('confirm')) return { success: false, error: 'As senhas precisam ser iguais.' };
        const result = mode === 'invite' ? await acceptPortalInvite({ token, name, password }) : await resetPortalPassword(token, password);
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
      {mode === 'login' && <PortalPasswordInput label="Senha" name="password" autoComplete="current-password" />}
      {needsNewPassword && <>
        <div>
          <PortalPasswordInput label="Nova senha" name="password" autoComplete="new-password" isNew />
          <p id="portal-password-hint" className={styles.hint}>Mínimo de {portalMinPasswordLength} caracteres.</p>
        </div>
        <PortalPasswordInput label="Confirme a senha" name="confirm" autoComplete="new-password" />
      </>}
    </>}
  </PortalForm>
  <nav className={styles.links} aria-label="Acesso ao portal">
    {mode !== 'login' && <Link href="/portal/entrar"><ArrowLeft size={16} aria-hidden="true" /> Voltar ao login</Link>}
    {(mode === 'login' || mode === 'reset') && <Link href="/portal/recuperar">{mode === 'reset' ? 'Solicitar novo link' : 'Esqueci minha senha'}</Link>}
  </nav></>;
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
