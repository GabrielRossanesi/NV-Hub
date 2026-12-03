'use server';

import { revalidatePath } from 'next/cache';
import { actionError, logServerError } from '../../../lib/action-errors';
import { requireTenantFeature } from '../../../lib/authorization';
import { saveLeadChange } from '../../../lib/lead-follow-up-data';
import { leadHref, leadQueueHref, type LeadChange } from '../../../lib/lead-follow-up';
import { getActiveOrganizationId, getSession } from '../../../lib/tenant';
import { getCurrentDatabaseTenantContext } from '../../../lib/tenant-context-actions';
import { serializable } from '../../../lib/transaction';

export async function changeCapturedLead(workspaceId: string, leadId: string, change: LeadChange) {
  try {
    const session = await getSession();
    if (!session || workspaceId !== await getActiveOrganizationId(session)) throw new Error('Abra novamente o espaço de trabalho.');
    const context = await getCurrentDatabaseTenantContext();
    if (!context?.features.clients || context.organization.id !== workspaceId || context.supportMode) throw new Error('Gestão de leads indisponível.');
    await requireTenantFeature(workspaceId, 'clients', true);
    await serializable(tx => saveLeadChange(tx, { organizationId: workspaceId, leadId, userId: session.user.id, actorName: session.user.name }, change));
    revalidatePath(leadQueueHref);
    revalidatePath(leadHref(leadId));
    revalidatePath('/pendencias');
    return { ok: true as const };
  } catch (error) {
    logServerError('lead.follow-up', error);
    return { ok: false as const, error: actionError(error, 'Não foi possível salvar o atendimento. Tente novamente.') };
  }
}
