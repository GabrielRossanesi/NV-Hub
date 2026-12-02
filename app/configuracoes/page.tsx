import { isDatabaseDataMode } from '../../lib/data-mode';
import ModuleUnavailable from '../../components/module-unavailable';
import SandboxPage from './SandboxPage';
export default function Page() {
  return isDatabaseDataMode ? <ModuleUnavailable title="Configurações e integrações" /> : <SandboxPage />;
}
