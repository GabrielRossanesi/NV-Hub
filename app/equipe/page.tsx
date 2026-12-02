import { getTeamDirectory } from '../admin/actions';
import UsersDirectory from '../../components/admin/users-directory';
import { isDatabaseDataMode } from '../../lib/data-mode';
export default async function TeamPage() {
  if (!isDatabaseDataMode) return <p className="text-sm text-foreground-muted">A gestão de equipe exige uma conexão autenticada ao banco.</p>;
  return <UsersDirectory initial={await getTeamDirectory()} tenant />;
}
