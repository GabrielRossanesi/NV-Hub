'use client';

import { useOperationNotifications } from '../../hooks/useOperationNotifications';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { authClient } from '../../lib/auth-client';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import { passwordLengthHint, validPasswordLength } from '../../lib/password-policy';
import { getPersonalSessions } from './actions';

export default function AccountSecurity({ enrolled, verified }: { enrolled: boolean; verified: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false); const [message, setMessage] = useState(''); const [error, setError] = useState('');
  useOperationNotifications({ busy, error, success: message });
  const [password, setPassword] = useState(''); const [nextPassword, setNextPassword] = useState(''); const [confirmation, setConfirmation] = useState('');
  const [mfaPassword, setMfaPassword] = useState(''); const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; backupCodes: string[] } | null>(null);
  const [sessions, setSessions] = useState<Awaited<ReturnType<typeof getPersonalSessions>> | null>(null);
  const [sessionsError, setSessionsError] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  async function loadSessions() { setSessionsError(false); try { setSessions(await getPersonalSessions()); } catch { setSessionsError(true); } }
  useEffect(() => { void Promise.resolve().then(() => loadSessions()); }, []);
  async function run(operation: () => Promise<void>, success: string) {
    if (busy) return; setBusy(true); setError(''); setMessage('');
    try { await operation(); setMessage(success); router.refresh(); } catch { setError('Não foi possível concluir. Confira os dados; sua sessão pode exigir um novo login.'); } finally { setBusy(false); }
  }
  return <div className="space-y-8">
    <section className="nv-account-section"><div><h2 className="font-semibold">Verificação em duas etapas</h2><p className="mt-1 text-sm text-foreground-muted">{enrolled ? 'MFA configurado' : 'MFA não configurado'} · {verified ? 'Sessão verificada' : 'Sessão sem verificação MFA'}</p></div><div className="space-y-4">
      {setup ? <><p className="text-sm text-foreground-secondary">Adicione esta chave ao seu autenticador como conta baseada em tempo.</p><code className="block select-all break-all rounded-md bg-surface-subtle p-3 text-sm">{setup.secret}</code><p className="text-sm">Guarde os códigos de recuperação antes de confirmar.</p><ul className="grid grid-cols-2 gap-2 rounded-md bg-surface-subtle p-3 font-mono text-xs">{setup.backupCodes.map(c => <li key={c} className="select-all">{c}</li>)}</ul></> : !enrolled && <Input label="Senha atual para configurar o autenticador" type="password" autoComplete="current-password" value={mfaPassword} onChange={e => setMfaPassword(e.target.value)} />}
      {setup || enrolled && !verified ? <form className="space-y-3" onSubmit={e => { e.preventDefault(); void run(async () => { const result = await authClient.twoFactor.verifyTotp({ code, trustDevice: false }); if (result.error) throw result.error; setCode(''); setSetup(null); }, 'Autenticador verificado.'); }}><Input label="Código do autenticador" autoComplete="one-time-code" inputMode="numeric" maxLength={6} pattern="[0-9]{6}" required value={code} onChange={e => setCode(e.target.value)} /><Button disabled={busy}>Confirmar código</Button></form> : !enrolled && <Button disabled={busy || !mfaPassword} onClick={() => void run(async () => { const result = await authClient.twoFactor.enable({ password: mfaPassword, method: 'totp' }); if (result.error || !result.data || !('totpURI' in result.data) || !result.data.totpURI || !result.data.backupCodes) throw new Error(); const secret = new URL(result.data.totpURI).searchParams.get('secret'); if (!secret) throw new Error(); setSetup({ secret, backupCodes: result.data.backupCodes }); setMfaPassword(''); }, 'Confirme o código para ativar o MFA.')}>Configurar autenticador</Button>}
      {enrolled && verified && <p className="text-sm text-foreground-muted">Use seus códigos de recuperação na tela de entrada se perder o autenticador. A recuperação de acesso privilegiado deve ser solicitada à administração.</p>}
    </div></section>
    <section className="nv-account-section"><div><h2 className="font-semibold">Alterar senha</h2><p className="mt-1 text-sm text-foreground-muted">Informe sua senha atual. {passwordLengthHint}</p></div><form className="space-y-4" onSubmit={e => { e.preventDefault(); void run(async () => { if (nextPassword !== confirmation || !validPasswordLength(nextPassword)) throw new Error(); const result = await authClient.changePassword({ currentPassword: password, newPassword: nextPassword, revokeOtherSessions: false }); if (result.error) throw result.error; setPassword(''); setNextPassword(''); setConfirmation(''); }, 'Senha alterada.'); }}><Input type="password" label="Senha atual" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /><Input type="password" label="Nova senha" autoComplete="new-password" value={nextPassword} onChange={e => setNextPassword(e.target.value)} required /><Input type="password" label="Confirmar nova senha" autoComplete="new-password" value={confirmation} onChange={e => setConfirmation(e.target.value)} required />{confirmation && nextPassword !== confirmation && <p className="text-label text-danger">As senhas não coincidem.</p>}<Button disabled={busy || !password || !validPasswordLength(nextPassword) || nextPassword !== confirmation} aria-busy={busy}>{busy ? 'Salvando…' : 'Alterar senha'}</Button></form></section>
    <section className="nv-account-section"><div><h2 className="font-semibold">Sessões</h2><p className="mt-1 text-sm text-foreground-muted">Encerrar as outras sessões bloqueia suas próximas requisições autenticadas. Esta sessão permanece aberta.</p></div><div className="space-y-4">{sessionsError ? <div role="alert"><p className="mb-2 text-sm text-danger">Não foi possível carregar as sessões.</p><Button variant="outline" onClick={() => void loadSessions()}>Tentar novamente</Button></div> : sessions ? <ul className="divide-y divide-border">{sessions.map(s => <li key={s.id} className="py-3"><p className="text-sm font-medium">{s.current ? 'Sessão atual' : 'Outra sessão'}</p><p className="mt-1 break-words text-label text-foreground-muted">{s.device}</p><p className="mt-1 text-caption text-foreground-muted">Iniciada em {new Date(s.createdAt).toLocaleString('pt-BR')} · expira em {new Date(s.expiresAt).toLocaleString('pt-BR')}</p></li>)}</ul> : <p role="status" className="text-sm text-foreground-muted">Carregando sessões…</p>}
      {confirmRevoke ? <div className="space-y-3 rounded-md border border-warning/30 bg-warning-subtle p-3"><p className="text-sm">Os outros dispositivos precisarão entrar novamente. Confirmar?</p><div className="flex flex-wrap gap-2"><Button variant="danger" disabled={busy} onClick={() => void run(async () => { const result = await authClient.revokeOtherSessions(); if (result.error) throw result.error; setConfirmRevoke(false); await loadSessions(); }, 'Outras sessões encerradas.')}>Confirmar encerramento</Button><Button variant="outline" onClick={() => setConfirmRevoke(false)}>Cancelar</Button></div></div> : <Button variant="outline" disabled={busy || !sessions?.some(s => !s.current)} onClick={() => setConfirmRevoke(true)}>Encerrar outras sessões</Button>}
    </div></section>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}{message && <p role="status" className="text-sm text-success">{message}</p>}
  </div>;
}
