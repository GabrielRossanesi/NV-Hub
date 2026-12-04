'use server';

import prisma from '../../lib/prisma';
import { getActiveOrganizationId, validateTenantAccess } from '../../lib/tenant';
import { requireClientRelation, requireTenantFeature, tenantAuditAction } from '../../lib/authorization';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { encryptionReady, sealCredentials, openCredentials, captureKey, hashCaptureKey } from '../../lib/ads-crypto';
import { accountIdValue, budgetValue, credentialsValue, providerValue } from '../../lib/ads-validation';
import { fetchAdReport } from '../../lib/ads-providers';
import { serializable } from '../../lib/transaction';
import { actionError, logServerError } from '../../lib/action-errors';
import { checkRateLimit } from '../../lib/rate-limit';
import { permissionDecision } from '../../lib/access-policy';
import { getPlanDefaultFeatures } from '../../lib/organization-policy';
import type { AdCredentials, AdProvider, ClientAdsView } from '../../lib/ads-types';

async function context(clientId: string, manage = false) {
  if (!isDatabaseDataMode) throw new Error('Integrações reais estão disponíveis no ambiente conectado ao banco.');
  const organizationId = await getActiveOrganizationId();
  const member = await requireTenantFeature(organizationId, 'clients', manage);
  if (manage && !['owner', 'admin'].includes(member.role)) throw new Error('Somente administradores podem gerenciar credenciais e sincronizações.');
  await requireClientRelation(organizationId, clientId);
  return { organizationId, member };
}
function errorMessage(error: unknown) {
  logServerError('client.ads', error);
  if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return 'Esta conta de anúncios já está vinculada a outro cliente da empresa.';
  if (error && typeof error === 'object' && 'code' in error && ['P2021', 'P2022'].includes(String(error.code))) return 'A atualização de tráfego pago precisa ser aplicada ao banco deste ambiente.';
  return actionError(error, 'Não foi possível acessar as integrações. Tente novamente.');
}
const binding = (org: string, client: string, provider: string, account: string) => JSON.stringify([org, client, provider, account]);

export async function getClientAds(clientId: string): Promise<{ success: true; data: ClientAdsView } | { success: false; error: string }> {
  try {
    const { organizationId, member } = await context(clientId);
    const [connections, intake, leads, leadCount] = await Promise.all([
      prisma.adConnection.findMany({ where: { organizationId, clientId },
        // Credentials are deliberately excluded, even for administrators.
        select: { id: true, provider: true, accountId: true, accountName: true, currency: true, timezone: true,
          budget: true, amountDue: true, lastSyncAt: true, lastError: true, periodStart: true, periodEnd: true,
          campaigns: { select: { externalId: true, name: true, status: true, spend: true, clicks: true, impressions: true, conversions: true }, orderBy: { spend: 'desc' } } },
        orderBy: [{ provider: 'asc' }, { accountId: 'asc' }] }),
      prisma.leadIntake.findUnique({ where: { clientId_organizationId: { clientId, organizationId } }, select: { id: true } }),
      prisma.capturedLead.findMany({ where: { organizationId, clientId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50,
        select: { id: true, name: true, email: true, phone: true, source: true, medium: true, campaign: true, campaignId: true, gclid: true, fbclid: true, createdAt: true } }),
      prisma.capturedLead.count({ where: { organizationId, clientId } }),
    ]);
    return { success: true, data: { canManage: ['owner', 'admin'].includes(member.role) && permissionDecision(member.role, 'clients.write', member.permissionOverrides).allowed,
      encryptionReady: encryptionReady(), intakeEnabled: !!intake, leadCount,
      leads: leads.map(lead => ({ ...lead, createdAt: lead.createdAt.toISOString() })),
      connections: connections.map(item => ({ ...item, provider: item.provider as AdProvider,
        budget: item.budget === null ? null : Number(item.budget), amountDue: item.amountDue === null ? null : Number(item.amountDue), lastSyncAt: item.lastSyncAt?.toISOString() || null,
        campaigns: item.campaigns.map(campaign => ({ ...campaign, spend: Number(campaign.spend), clicks: Number(campaign.clicks), impressions: Number(campaign.impressions) })) })) } };
  } catch (error) { return { success: false, error: errorMessage(error) }; }
}

export async function connectAdAccount(clientId: string, input: { provider: AdProvider; accountId: string; credentials: AdCredentials; budget?: number | null }) {
  try {
    const { organizationId, member } = await context(clientId, true);
    const provider = providerValue(input.provider), accountId = accountIdValue(provider, input.accountId);
    const credentials = credentialsValue(provider, input.credentials), budget = budgetValue(input.budget);
    // Validate encryption before contacting providers; do not send tokens if storage is unavailable.
    const sealed = sealCredentials(credentials, binding(organizationId, clientId, provider, accountId));
    const rate = await checkRateLimit(`ads-connect:${organizationId}:${member.userId}`, 10, 60_000);
    if (!rate.allowed) throw new Error('Aguarde um minuto antes de testar outra conexão.');
    const report = await fetchAdReport(provider, accountId, credentials);
    await serializable(async tx => {
      const saved = await tx.adConnection.upsert({
        where: { organizationId_clientId_provider_accountId: { organizationId, clientId, provider, accountId } },
        create: { organizationId, clientId, provider, accountId, credentials: sealed, budget },
        update: { credentials: sealed, ...(input.budget !== undefined ? { budget } : {}), revision: { increment: 1 } },
      });
      await tx.adConnection.update({ where: { id: saved.id }, data: { accountName: report.accountName, currency: report.currency, timezone: report.timezone,
        amountDue: report.amountDue, periodStart: report.periodStart, periodEnd: report.periodEnd, lastSyncAt: new Date(), lastError: null } });
      await tx.adCampaign.deleteMany({ where: { connectionId: saved.id } });
      if (report.campaigns.length) await tx.adCampaign.createMany({ data: report.campaigns.map(c => ({ ...c, connectionId: saved.id, impressions: BigInt(c.impressions), clicks: BigInt(c.clicks) })) });
      await tx.auditLog.create({ data: { organizationId, userId: member.userId, target: clientId, action: tenantAuditAction('ads.connected', member), details: { provider, accountId } } });
    });
    return { success: true as const };
  } catch (error) { return { success: false as const, error: errorMessage(error) }; }
}

export async function syncAdAccount(clientId: string, connectionId: string) {
  let version: { id: string; organizationId: string; clientId: string; revision: number } | undefined;
  try {
    const { organizationId, member } = await context(clientId, true);
    const rate = await checkRateLimit(`ads-sync:${organizationId}:${clientId}`, 6, 60_000);
    if (!rate.allowed) throw new Error('Aguarde um minuto antes de sincronizar novamente.');
    const connection = await prisma.adConnection.findFirst({ where: { id: connectionId, organizationId, clientId } });
    if (!connection) throw new Error('Conta de anúncios não encontrada neste cliente.');
    version = { id: connection.id, organizationId, clientId, revision: connection.revision };
    const credentials = openCredentials<AdCredentials>(connection.credentials, binding(organizationId, clientId, connection.provider, connection.accountId));
    const report = await fetchAdReport(providerValue(connection.provider), connection.accountId, credentials);
    await serializable(async tx => {
      const saved = await tx.adConnection.updateMany({ where: version, data: { revision: { increment: 1 }, accountName: report.accountName, currency: report.currency,
        timezone: report.timezone, amountDue: report.amountDue, periodStart: report.periodStart, periodEnd: report.periodEnd, lastSyncAt: new Date(), lastError: null } });
      if (!saved.count) throw new Error('A conexão mudou durante a consulta. Atualize a tela e tente novamente.');
      await tx.adCampaign.deleteMany({ where: { connectionId } });
      if (report.campaigns.length) await tx.adCampaign.createMany({ data: report.campaigns.map(c => ({ ...c, connectionId, impressions: BigInt(c.impressions), clicks: BigInt(c.clicks) })) });
      await tx.auditLog.create({ data: { organizationId, userId: member.userId, target: clientId, action: tenantAuditAction('ads.synced', member), details: { connectionId } } });
    });
    return { success: true as const };
  } catch (error) {
    const message = errorMessage(error);
    if (version) await prisma.adConnection.updateMany({ where: version, data: { lastError: message } }).catch(() => undefined);
    return { success: false as const, error: message };
  }
}

export async function updateAdBudget(clientId: string, connectionId: string, budget: number | null) {
  try {
    const { organizationId, member } = await context(clientId, true);
    await serializable(async tx => {
      const result = await tx.adConnection.updateMany({ where: { id: connectionId, organizationId, clientId }, data: { budget: budgetValue(budget), revision: { increment: 1 } } });
      if (!result.count) throw new Error('Conta de anúncios não encontrada neste cliente.');
      await tx.auditLog.create({ data: { organizationId, userId: member.userId, target: clientId, action: tenantAuditAction('ads.budget.updated', member), details: { connectionId } } });
    });
    return { success: true as const };
  } catch (error) { return { success: false as const, error: errorMessage(error) }; }
}

export async function disconnectAdAccount(clientId: string, connectionId: string) {
  try {
    const { organizationId, member } = await context(clientId, true);
    await serializable(async tx => {
      const result = await tx.adConnection.deleteMany({ where: { id: connectionId, organizationId, clientId } });
      if (!result.count) throw new Error('Conta de anúncios não encontrada neste cliente.');
      await tx.auditLog.create({ data: { organizationId, userId: member.userId, target: clientId, action: tenantAuditAction('ads.disconnected', member), details: { connectionId } } });
    });
    return { success: true as const };
  } catch (error) { return { success: false as const, error: errorMessage(error) }; }
}

export async function manageLeadIntake(clientId: string, enabled: boolean) {
  try {
    const { organizationId, member } = await context(clientId, true);
    if (typeof enabled !== 'boolean') throw new Error('Ação inválida.');
    const key = enabled ? captureKey() : null;
    await serializable(async tx => {
      if (key) await tx.leadIntake.upsert({ where: { clientId_organizationId: { clientId, organizationId } }, create: { organizationId, clientId, keyHash: hashCaptureKey(key) }, update: { keyHash: hashCaptureKey(key) } });
      else await tx.leadIntake.deleteMany({ where: { organizationId, clientId } });
      await tx.auditLog.create({ data: { organizationId, userId: member.userId, target: clientId, action: tenantAuditAction(key ? 'ads.intake.rotated' : 'ads.intake.disabled', member) } });
    });
    return { success: true as const, key };
  } catch (error) { return { success: false as const, error: errorMessage(error) }; }
}

export async function getCompanySettings() {
  if (!isDatabaseDataMode) throw new Error('Ambiente demonstrativo.');
  const organizationId = await getActiveOrganizationId();
  const member = await validateTenantAccess(organizationId);
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { id: true, name: true, slug: true, planId: true, features: { select: { clients: true } } } });
  let clients: { id: string; companyName: string }[] = [];
  const clientsEnabled = organization.features?.clients ?? getPlanDefaultFeatures(organization.planId as 'starter' | 'pro' | 'enterprise').clients;
  if (permissionDecision(member.role, 'clients.read', member.permissionOverrides, clientsEnabled).allowed) {
    clients = await prisma.client.findMany({ where: { organizationId, archivedAt: null, status: { not: 'archived' } }, select: { id: true, companyName: true }, orderBy: { companyName: 'asc' } });
  }
  return { organization, clients, encryptionReady: encryptionReady(), canManage: ['owner', 'admin'].includes(member.role) };
}

export async function saveCompanySettings(name: string) {
  try {
    if (!isDatabaseDataMode) throw new Error('Ambiente demonstrativo.');
    const organizationId = await getActiveOrganizationId();
    const member = await validateTenantAccess(organizationId);
    if (!['owner', 'admin'].includes(member.role)) throw new Error('Somente administradores podem alterar os dados da empresa.');
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 160 || /[\x00-\x1f]/.test(name)) throw new Error('Informe um nome de 2 a 160 caracteres.');
    await serializable(async tx => {
      await tx.organization.update({ where: { id: organizationId }, data: { name: name.trim() } });
      await tx.auditLog.create({ data: { organizationId, userId: member.userId, action: tenantAuditAction('organization.settings.updated', member) } });
    });
    return { success: true as const };
  } catch (error) { return { success: false as const, error: errorMessage(error) }; }
}
