import { getPersonalProfile } from './actions';
import AccountPage from './AccountPage';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { requireInternalPageSession } from '../../lib/tenant';
export default async function ProfilePage() {
  if (!isDatabaseDataMode) return <div><h1 className="text-page-title font-semibold">Minha conta</h1><p className="mt-3 text-sm text-foreground-muted">Entre com uma conta autenticada para editar o perfil, a segurança e consultar atividade pessoal.</p></div>;
  await requireInternalPageSession();
  return <AccountPage initial={await getPersonalProfile()} />;
}
