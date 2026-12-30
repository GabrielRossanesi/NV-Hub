'use server';

import { claimIntent } from '../../lib/write-intent';
import { revalidatePath } from 'next/cache';
import { actionError, logServerError } from '../../lib/action-errors';
import { getPortalSession, resolvePortalAccess } from '../../lib/portal-access';
import { portalPublications, portalScope } from '../../lib/portal-data';
import { getStageLabels, parseCommercialChange, resolveCommercialStage } from '../../lib/portal-leads';
import { portalPath, portalText } from '../../lib/portal-policy';
import { applyPublicationDecision, changedReview, reviewSelect } from '../../lib/publication-approval';
import { serializable } from '../../lib/transaction';

export async function portalVisit(accessId: string) {
  try {
    const session = await getPortalSession();
    if (!session || typeof accessId !== 'string' || accessId.length > 128) return;
    await serializable(async tx => {
      const access = await resolvePortalAccess(tx, session.user.id, accessId, session.session.id);
      if (!access) return;
      const now = new Date();
      const change = await tx.clientPortalAccess.updateMany({ where: { id: accessId, userId: session.user.id, status: 'active',
        OR: [{ lastAccessAt: null }, { lastAccessAt: { lt: new Date(now.getTime() - 15 * 60_000) } }] }, data: { lastAccessAt: now } });
      if (change.count) await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: session.user.id, target: access.clientId, action: 'CLIENT_PORTAL_VISITED' } });
    });
  } catch (error) { logServerError('portal.visit', error); }
}

export async function portalNotificationSettings(accessId: string, form: FormData) {
  try {
    const session = await getPortalSession();
    if (!session) throw new Error('Entre novamente.');
    await serializable(async tx => {
      const access = await resolvePortalAccess(tx, session.user.id, accessId, session.session.id);
      if (!access) throw new Error('Acesso indisponível.');
      const data = form.get('read') === 'on' ? { notificationsSeenAt: new Date() } : { notifications: form.get('enabled') === 'on' };
      await tx.clientPortalAccess.update({ where: { id: access.id }, data });
    });
    revalidatePath(portalPath(accessId, 'avisos'));
    return { success: true as const };
  } catch (error) { return { success: false as const, error: actionError(error) }; }
}

export async function savePortalLead(accessId: string, leadId: string, form: FormData) {
  try {
    const session = await getPortalSession();
    if (!session) throw new Error('Entre novamente.');
    const update = parseCommercialChange(form);
    const version = Number(portalText(form.get('version'), 12));
    if (!Number.isSafeInteger(version) || version < 0) throw new Error('Atualize a página antes de salvar.');
    await serializable(async tx => {
      const access = await resolvePortalAccess(tx, session.user.id, accessId, session.session.id);
      if (!access?.grants.editLeads) throw new Error('Seu acesso não permite editar leads.');
      const scope = { ...portalScope(access), id: leadId };
      const current = await tx.capturedLead.findFirst({ where: scope, select: { version: true, status: true, portalStage: true,
        quality: true, lossReason: true, saleValue: true, convertedAt: true, nextAction: true, nextActionDate: true, firstContactAt: true, lastContactAt: true } });
      if (!current) throw new Error('Lead indisponível.');
      const receipt = await claimIntent(tx, access.organizationId, session.user.id, 'portal-lead', form.get('intent'), { accessId, leadId, version, update });
      if (receipt.replay) return;
      if (current.version !== version) throw new Error('O lead mudou em outra sessão. Atualize a página antes de salvar.');
      // Clear only the unchanged reminder explicitly fulfilled by this contact.
      const next = { ...update.data };
      if (update.contact && current.nextActionDate && next.nextActionDate?.getTime() === current.nextActionDate.getTime()
        && next.nextAction === current.nextAction) {
        next.nextAction = null;
        next.nextActionDate = null;
      }
      const now = new Date();
      const before = resolveCommercialStage(current), after = update.data.portalStage;
      const labels = getStageLabels(access.client.portalStages);
      const changes = [before !== after && `Etapa: ${labels[before]} → ${labels[after]}`,
        current.quality !== update.data.quality && 'Classificação atualizada.', current.lossReason !== update.data.lossReason && 'Motivo da perda atualizado.',
        (current.saleValue?.toNumber() ?? null) !== (update.data.saleValue ? Number(update.data.saleValue) : null) && 'Valor da venda atualizado.',
        (current.nextAction !== next.nextAction || current.nextActionDate?.getTime() !== next.nextActionDate?.getTime()) && 'Próximo contato atualizado.',
        update.contact && 'Contato realizado.', update.note].filter(Boolean);
      if (!changes.length) return;
      const saved = await tx.capturedLead.updateMany({ where: { ...scope, version }, data: { ...next,
        convertedAt: update.data.status === 'won' ? current.convertedAt ?? now : null,
        ...(update.contact ? { firstContactAt: current.firstContactAt ?? (current.lastContactAt ? null : now), lastContactAt: now } : {}), version: { increment: 1 } } });
      if (!saved.count) throw new Error('O lead mudou. Atualize a página.');
      await tx.leadActivity.create({ data: { id: receipt.resultId, leadId, organizationId: access.organizationId, actorName: access.user.name, kind: 'update', visibleInPortal: true, detail: changes.join('\n') } });
      await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: session.user.id, target: leadId,
        action: 'CLIENT_PORTAL_LEAD_UPDATED', details: { clientId: access.clientId, from: before, to: after } } });
    });
    revalidatePath(`${portalPath(accessId, 'leads')}/${encodeURIComponent(leadId)}`);
    revalidatePath(`/trafego/atendimento/${encodeURIComponent(leadId)}`);
    return { success: true as const };
  } catch (error) {
    logServerError('portal.lead.update', error);
    return { success: false as const, error: actionError(error) };
  }
}

export async function decidePortalPublication(accessId: string, publicationId: string, form: FormData) {
  try {
    const session = await getPortalSession();
    if (!session) throw new Error('Entre novamente.');
    if (typeof accessId !== 'string' || !accessId.trim() || typeof publicationId !== 'string' || !publicationId.trim()) {
      throw new Error('Publicação indisponível.');
    }
    const decision = form.get('decision');
    // Uma repetição após conflito não pode confirmar uma decisão iniciada antes da rotação.
    let initialToken: string | undefined;
    const comment = portalText(form.get('comment') ?? '', 2000);
    if ((decision !== 'approved' && decision !== 'changes_requested' && decision !== 'comment') || (decision !== 'approved' && !comment)) throw new Error('Informe sua decisão ou escreva um comentário.');
    await serializable(async tx => {
      const access = await resolvePortalAccess(tx, session.user.id, accessId, session.session.id);
      if (!access?.grants.approve) throw new Error('Seu acesso não permite aprovar publicações.');
      const where = { ...portalPublications(access), id: publicationId };
      const row = await tx.publication.findFirst({ where, select: { ...reviewSelect, approvalToken: true } });
      if (!row) throw new Error('Publicação indisponível.');
      if (decision === 'comment') {
        const receipt = await claimIntent(tx, access.organizationId, session.user.id, 'portal-comment', form.get('intent'),
          { accessId, publicationId, revision: form.get('revision'), comment });
        if (receipt.replay) return;
      }
      initialToken ??= row.approvalToken;
      if (row.approvalToken !== initialToken) throw new Error(changedReview);
      const recorded = await applyPublicationDecision(tx, row, where, {
        revision: Number(form.get('revision')), decision, comment: comment || null,
        author: { id: session.user.id, name: access.user.name },
      });
      if (!recorded) return;
      await tx.auditLog.create({ data: { organizationId: access.organizationId, userId: session.user.id, target: publicationId,
        action: decision === 'comment' ? 'CLIENT_PORTAL_PUBLICATION_COMMENT' : decision === 'approved' ? 'CLIENT_PORTAL_PUBLICATION_APPROVED' : 'CLIENT_PORTAL_PUBLICATION_CHANGES',
        details: { clientId: access.clientId, revision: row.revision } } });
    });
    revalidatePath(`${portalPath(accessId, 'social')}/${encodeURIComponent(publicationId)}`);
    revalidatePath('/publicacoes');
    return { success: true as const };
  } catch (error) { return { success: false as const, error: actionError(error) }; }
}
