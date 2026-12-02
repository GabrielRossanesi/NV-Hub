import { getUserDirectory } from '../actions';
import UsersDirectory from '../../../components/admin/users-directory';
import { getSession } from '../../../lib/tenant';
import { isDatabaseDataMode } from '../../../lib/data-mode';
export default async function UsersPage() {
  if (!isDatabaseDataMode) return <p className="text-sm text-foreground-muted">A gestão de identidades exige uma conexão autenticada ao banco.</p>;
  const [data, session] = await Promise.all([getUserDirectory(), getSession()]);
  return <UsersDirectory initial={data} platformRole={session?.user.platformRole} />;
}
