'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import { authClient, signIn, signOut } from '../../lib/auth-client';
import { passwordLengthHint } from '../../lib/password-policy';
import { acceptPortalInvite, requestPortalPassword, resetPortalPassword } from './identity-actions';
import { portalVisit } from './customer-actions';

type ActionResult = { success: true } | { success: false; error?: string };

export function PortalForm({ action, children, submit = 'Salvar', onSuccess }: { action: (form: FormData) => Promise<ActionResult>; children: React.ReactNode; submit?: string; onSuccess?: string }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string }>();
  const router = useRouter();
  return <form className="space-y-4" onSubmit={async event => {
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

export function PortalAuthForm({ mode }: { mode: 'login' | 'invite' | 'recovery' | 'reset' }) {
  const router = useRouter();
  const [done, setDone] = useState(false);
  const [mfa, setMfa] = useState(false);
  const session = authClient.useSession();
  const signedIn = !!session.data;
  if (done) return <div className="space-y-4">
    <p role="status">{mode === 'recovery' ? 'Se houver uma conta do portal com esse e-mail, você receberá o link.' : mode === 'invite' ? 'Convite aceito.' : 'Senha redefinida.'}</p>
    <Link href={mode === 'invite' && signedIn ? '/portal/area' : '/portal/entrar'} className="font-semibold text-primary underline">Continuar</Link>
  </div>;
  return <PortalForm submit={mfa ? 'Verificar código' : { login: 'Entrar', invite: signedIn ? 'Aceitar convite' : 'Criar conta', recovery: 'Enviar link', reset: 'Salvar senha' }[mode]}
    action={async form => {
      if (mode === 'recovery') { const result = await requestPortalPassword(form); if (result.success) setDone(true); return result; }
      if (mode === 'invite' || mode === 'reset') {
        const token = window.location.hash.slice(1);
        if (!token) return { success: false, error: 'Abra o link completo recebido da equipe ou por e-mail.' };
        const name = String(form.get('name') ?? ''), password = String(form.get('password') ?? '');
        if (!signedIn && password !== form.get('confirm') || mode === 'reset' && password !== form.get('confirm')) return { success: false, error: 'As senhas precisam ser iguais.' };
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
      {(mode === 'login' || mode === 'reset' || mode === 'invite' && !signedIn) && <Input label={mode === 'login' ? 'Senha' : 'Nova senha'} name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required />}
      {(mode === 'reset' || mode === 'invite' && !signedIn) && <><Input label="Confirme a senha" name="confirm" type="password" autoComplete="new-password" required /><p className="text-sm text-foreground-muted">{passwordLengthHint}</p></>}
    </>}
  </PortalForm>;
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
