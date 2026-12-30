import { choiceLabel } from '../../../lib/choice-label';
import ModuleUnavailable from '../../../components/module-unavailable';
import { PageHeader } from '../../../components/ui/page-header';
import prisma from '../../../lib/prisma';
import { operationalToday, taskDay } from '../../../lib/task-template-plan';
import { getCurrentDatabaseTenantContext } from '../../../lib/tenant-context-actions';
import TitleForm from '../title-form';

export default async function NewFinancePage() {
  const context = await getCurrentDatabaseTenantContext();
  if (!context?.features.financial || !context.writableFeatures?.includes('financial')) {
    return <ModuleUnavailable title="Novo lançamento" description="Você precisa de acesso para gerenciar o Financeiro." />;
  }
  const workspaceId = context.organization.id;
  const clients = context.features.clients ? await prisma.client.findMany({
    where: { organizationId: workspaceId, archivedAt: null, status: { not: 'archived' } },
    select: { id: true, companyName: true }, orderBy: { companyName: 'asc' },
  }) : [];
  return <div className="mx-auto max-w-4xl space-y-5">
    <PageHeader title="Novo lançamento" variant="operational" description="Cadastre uma conta a pagar ou a receber." />
    <TitleForm workspaceId={workspaceId} clients={clients.map(client => ({ value: client.id, label: choiceLabel(client.companyName, client.id) }))} today={taskDay(operationalToday())} />
  </div>;
}
