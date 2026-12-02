import { getSession, getPlatformAccount } from './tenant';
import { isDatabaseDataMode } from './data-mode';
import { isPrivilegedRole, platformMfaVerified } from './platform-security';

export async function requirePersonalAccount() {
  if (!isDatabaseDataMode) throw new Error('Recursos pessoais exigem uma conta autenticada.');
  const session = await getSession();
  if (!session) throw new Error('Entre na sua conta para continuar.');
  const account = await getPlatformAccount(session.user.id);
  if (!account || account.disabledAt) throw new Error('Conta indisponível. Entre em contato com a administração.');
  if (account.mustChangePassword) throw new Error('Altere sua senha inicial antes de continuar.');
  if (isPrivilegedRole(account.platformRole) && !platformMfaVerified(account, session.session)) throw new Error('Verifique sua sessão com o segundo fator.');
  return { ...session, user: { ...session.user, platformRole: account.platformRole } };
}
