import { getRealPublications } from '../publicacoes/actions';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { getClients } from '../clientes/actions';
import { getTasks } from '../tarefas/actions';
import DashboardPageClient from './DashboardPageClient';

export default async function DashboardPage() {
  if (!isDatabaseDataMode) {
    return <DashboardPageClient initialClients={[]} initialTasks={[]} />;
  }

  const context = await getCurrentDatabaseTenantContext();
  const [clients, tasks, publications] = await measureServerTiming('dashboard/data-total', () =>
    Promise.allSettled([
      context?.features.clients ? getClients(false, true) : Promise.resolve([]),
      context?.features.tasks ? getTasks(false, false) : Promise.resolve([]),
      context?.features.publications ? getRealPublications(true) : Promise.resolve([]),
    ]),
  );
  return (
    <DashboardPageClient
      initialClients={clients.status === 'fulfilled' ? clients.value : null}
      initialTasks={tasks.status === 'fulfilled' ? tasks.value : null}
      initialPublications={publications.status === 'fulfilled' ? publications.value : null}
    />
  );
}
