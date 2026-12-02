import { isDatabaseDataMode } from '../../lib/data-mode';
import SandboxPage from './SandboxPage';
import CompanySettings from './CompanySettings';
import { getCompanySettings } from '../clientes/ads-actions';
export default async function Page() {
  if (!isDatabaseDataMode) return <SandboxPage />;
  const settings = await getCompanySettings();
  return <CompanySettings key={settings.organization.slug} settings={settings} />;
}
