import { getPublicationSummaries } from '../publicacoes/actions';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { measureServerTiming } from '../../lib/performance';
import { getClients } from '../clientes/actions';
import { getTasks } from '../tarefas/actions';
import DashboardPageClient from './DashboardPageClient';
import { operationalToday, taskDay } from '../../lib/task-template-plan';
import { getFinanceSummary } from '../../lib/tenant-finance-data';

export default async function DashboardPage() {
  if (!isDatabaseDataMode) {
    return <DashboardPageClient initialClients={[]} initialTasks={[]} />;
  }

  const context = await getCurrentDatabaseTenantContext();
  const today = operationalToday();
  const [clients, tasks, publications, finance] = await measureServerTiming('dashboard/data-total', () =>
    Promise.allSettled([
      context?.features.clients ? getClients() : Promise.resolve([]),
      context?.features.tasks ? getTasks(false, false) : Promise.resolve([]),
      context?.features.publications ? getPublicationSummaries() : Promise.resolve([]),
      context?.features.financial ? getFinanceSummary(context.organization.id, taskDay(today).slice(0, 7), today) : Promise.resolve(null),
    ]),
  );
  return (
    <DashboardPageClient
      initialClients={clients.status === 'fulfilled' ? clients.value : null}
      initialTasks={tasks.status === 'fulfilled' ? tasks.value : null}
      initialPublications={publications.status === 'fulfilled' ? publications.value : null}
      initialFinance={finance.status === 'fulfilled' && finance.value ? {
        received: finance.value.received, paid: finance.value.paid, toReceive: finance.value.toReceive, toPay: finance.value.toPay, entryCount: finance.value.entryCount,
      } : null}
    />
  );
}
