import { isDatabaseDataMode } from '../../lib/data-mode';
import SandboxPage from './SandboxPage';
import CompanySettings from './CompanySettings';
import { getCompanySettings } from '../clientes/ads-actions';
import { getCompanyServices } from '../clientes/service-actions';
export default async function Page() {
  if (!isDatabaseDataMode) return <SandboxPage />;
  const settings = await getCompanySettings();
  const catalog = await getCompanyServices(settings.organization.id);
  return <CompanySettings key={settings.organization.id} settings={settings} catalog={catalog} />;
}
