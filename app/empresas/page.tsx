import { isDatabaseDataMode } from '../../lib/data-mode';
import { guardPlatformPage } from '../../lib/platform-page';
import { getRealOrganizations } from './actions';
import CompaniesDirectory from '../../components/admin/companies-directory';
import SandboxPage from './SandboxPage';
export default async function CompaniesPage() {
  if (!isDatabaseDataMode) return <SandboxPage />;
  await guardPlatformPage('companies');
  return <CompaniesDirectory initial={await getRealOrganizations()} />;
}
