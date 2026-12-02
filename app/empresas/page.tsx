import { isDatabaseDataMode } from '../../lib/data-mode';
import { getRealOrganizations } from './actions';
import CompaniesDirectory from '../../components/admin/companies-directory';
import SandboxPage from './SandboxPage';
export default async function CompaniesPage() {
  if (!isDatabaseDataMode) return <SandboxPage />;
  return <CompaniesDirectory initial={await getRealOrganizations()} />;
}
