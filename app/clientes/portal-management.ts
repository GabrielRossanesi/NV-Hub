'use server';

import { randomBytes } from 'node:crypto';
import { actionError, logServerError } from '../../lib/action-errors';
import { portalHash } from '../../lib/client-portal';
import { civilDate } from '../../lib/civil-date';
import { managedPortalClient, portalManager } from '../../lib/portal-admin';
import { commercialStageKeys, commercialStages } from '../../lib/portal-leads';
import { portalMailConfigured, portalMailLink, sendPortalEmail } from '../../lib/portal-mail';
import { isPortalModule, parsePortalPermissions, portalEmail, portalServiceUrl, portalText } from '../../lib/portal-policy';
import { normalizeProfilePhoto } from '../../lib/profile-photo';
import { checkRateLimit } from '../../lib/rate-limit';
import { serializable } from '../../lib/transaction';

export async function getPortalManagement(organizationId: string, clientId: string) {
  try {
    const manager = await portalManager(organizationId);
    const data = await serializable(async tx => {
      const client = await managedPortalClient(tx, manager, clientId);
      const scope = { organizationId, clientId };
      const [accesses, services, ads, events, reports, brand] = await Promise.all([
        tx.clientPortalAccess.findMany({ where: scope, orderBy: { createdAt: 'desc' }, select: { id: true, email: true, status: true, permissions: true, lastAccessAt: true, inviteExpiresAt: true } }),
        tx.clientService.findMany({ where: { ...scope, service: { archivedAt: null } }, select: { serviceId: true, portalModule: true, portalUrl: true, startsOn: true, endsOn: true, portalPaused: true, service: { select: { name: true } } } }),
        tx.adConnection.findMany({ where: scope, select: { id: true, provider: true, accountName: true, lastSyncAt: true, lastError: true } }),
        tx.auditLog.findMany({ where: { organizationId, OR: [{ target: clientId, action: { startsWith: 'CLIENT_PORTAL_' } }, { action: { startsWith: 'CLIENT_PORTAL_' }, details: { path: ['clientId'], equals: clientId } }] }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, action: true, createdAt: true } }),
        tx.clientPortalReport.findMany({ where: { ...scope, archivedAt: null }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, title: true, createdAt: true } }),
        tx.clientPortalBrand.findUnique({ where: { organizationId }, select: { name: true, contact: true, primary: true, secondary: true, showSignature: true } }),
      ]);
      return { enabled: client.portalEnabled, stages: client.portalStages, accesses, services, ads: ads.map(({ lastError, ...ad }) => ({ ...ad, failed: Boolean(lastError) })), events, reports, brand, emailConfigured: portalMailConfigured() };
    });
    return { success: true as const, data };
  } catch (error) { return { success: false as const, error: actionError(error) }; }
}

function reportModules(values: FormDataEntryValue[]) {
  if (values.length > 6 || values.some(value => typeof value !== 'string' || value === 'reports' || !isPortalModule(value))) throw new Error('Selecione serviços válidos para o relatório.');
  return [...new Set(values as string[])];
}

export async function changePortalManagement(organizationId: string, clientId: string, form: FormData) {
  const operation = form.get('operation');
  try {
    const manager = await portalManager(organizationId);
    const email = operation === 'invite' ? portalEmail(form.get('email')) : null;
    const token = email ? randomBytes(32).toString('base64url') : null;
    const deliver = form.get('deliver') === 'on';
    if (email && !(await checkRateLimit(`portal-invite-send:${manager.userId}`, 25, 3600_000)).allowed) throw new Error('Limite de convites atingido. Tente mais tarde.');
    const logo = form.get('logo');
    const normalizedLogo = operation === 'brand' && typeof logo === 'string' && logo ? await normalizeProfilePhoto(logo) : undefined;
    const company = await serializable(async tx => {
      const client = await managedPortalClient(tx, manager, clientId);
      const scope = { organizationId, clientId };
      let event: string;
      switch (operation) {
        case 'enable': {
          const enabled = form.get('enabled') === 'on';
          await tx.client.update({ where: { id_organizationId: { id: clientId, organizationId } }, data: { portalEnabled: enabled } });
          event = enabled ? 'ENABLED' : 'DISABLED';
          break;
        }
        case 'invite': {
          if (!client.portalEnabled || !email || !token) throw new Error('Ative o portal antes de convidar usuários.');
          const account = await tx.user.findUnique({ where: { email }, select: { portalOnly: true } });
          if (account && !account.portalOnly) throw new Error('Use um e-mail que não pertença à equipe interna.');
          const key = { ...scope, email };
          const existing = await tx.clientPortalAccess.findUnique({ where: { organizationId_clientId_email: key }, select: { status: true, permissions: true } });
          if (existing && ['active', 'disabled'].includes(existing.status)) throw new Error('Este usuário já está vinculado ao cliente.');
          const permissions = existing?.status === 'pending' ? existing.permissions : parsePortalPermissions(form.getAll('permission'));
          const invitation = { status: 'pending', permissions, userId: null, inviteHash: portalHash(token), inviteExpiresAt: new Date(Date.now() + 7 * 86_400_000) };
          await tx.clientPortalAccess.upsert({ where: { organizationId_clientId_email: key }, create: { ...key, ...invitation }, update: invitation });
          event = existing?.status === 'pending' ? 'INVITE_RENEWED' : 'INVITE_CREATED';
          break;
        }
        case 'access': {
          const id = portalText(form.get('id'), 128);
          const next = form.get('status');
          const current = await tx.clientPortalAccess.findFirst({ where: { ...scope, id }, select: { status: true } });
          if (!current || current.status === 'revoked') throw new Error('Acesso indisponível.');
          if (next === 'active' && current.status !== 'disabled' || next === 'disabled' && current.status !== 'active') throw new Error('Transição de acesso inválida.');
          const data = next === 'active' || next === 'disabled' || next === 'revoked' ? { status: next, inviteHash: null, inviteExpiresAt: null }
            : { permissions: parsePortalPermissions(form.getAll('permission')) };
          await tx.clientPortalAccess.updateMany({ where: { ...scope, id }, data });
          event = next === 'revoked' ? 'ACCESS_REVOKED' : next === 'disabled' ? 'ACCESS_DISABLED' : next === 'active' ? 'ACCESS_ENABLED' : 'PERMISSIONS_UPDATED';
          break;
        }
        case 'service': {
          const serviceId = portalText(form.get('id'), 128);
          const portalModule = portalText(form.get('module'), 32);
          if (portalModule && !isPortalModule(portalModule)) throw new Error('Selecione um módulo válido.');
          const start = portalText(form.get('startsOn'), 10), end = portalText(form.get('endsOn'), 10);
          const startsOn = start ? civilDate(start) : null, endsOn = end ? civilDate(end) : null;
          if (startsOn && endsOn && startsOn > endsOn) throw new Error('O encerramento deve ocorrer após o início.');
          const updated = await tx.clientService.updateMany({ where: { ...scope, serviceId, service: { archivedAt: null } },
            data: { portalModule: portalModule || null, startsOn, endsOn, portalPaused: form.get('paused') === 'on', portalUrl: portalServiceUrl(form.get('url') ?? '') } });
          if (!updated.count) throw new Error('Serviço indisponível neste cliente.');
          event = 'SERVICE_UPDATED';
          break;
        }
        case 'stages': {
          const portalStages = Object.fromEntries(commercialStageKeys.map(key => [key, portalText(form.get(key), 60) || commercialStages[key].label]));
          if (new Set(Object.values(portalStages).map(label => label.toLocaleLowerCase('pt-BR'))).size !== commercialStageKeys.length) throw new Error('Use um nome diferente para cada etapa.');
          await tx.client.update({ where: { id_organizationId: { id: clientId, organizationId } }, data: { portalStages } });
          event = 'STAGES_UPDATED';
          break;
        }
        case 'report': {
          const title = portalText(form.get('title'), 120), body = portalText(form.get('body'), 12000);
          const periodStart = civilDate(portalText(form.get('start'), 10)), periodEnd = civilDate(portalText(form.get('end'), 10));
          if (!title || !body || periodStart > periodEnd) throw new Error('Preencha o título, o conteúdo e um período válido.');
          const modules = reportModules(form.getAll('module'));
          await tx.clientPortalReport.create({ data: { ...scope, title, body, periodStart, periodEnd, modules } });
          event = 'REPORT_SHARED';
          break;
        }
        case 'archiveReport': {
          const id = portalText(form.get('id'), 128);
          const updated = await tx.clientPortalReport.updateMany({ where: { ...scope, id, archivedAt: null }, data: { archivedAt: new Date() } });
          if (!updated.count) throw new Error('Relatório indisponível.');
          event = 'REPORT_ARCHIVED';
          break;
        }
        case 'brand': {
          const name = portalText(form.get('name'), 120), contact = portalText(form.get('contact'), 160);
          const primary = portalText(form.get('primary'), 7), secondary = portalText(form.get('secondary'), 7);
          if ([primary, secondary].some(color => color && !/^#[0-9a-f]{6}$/i.test(color))) throw new Error('Informe as cores no formato #RRGGBB.');
          const brand = { name: name || null, contact: contact || null, primary: primary || null, secondary: secondary || null,
            showSignature: form.get('signature') === 'on', logo: form.get('removeLogo') === 'on' ? null : normalizedLogo };
          await tx.clientPortalBrand.upsert({ where: { organizationId }, create: { organizationId, ...brand }, update: brand });
          event = 'BRAND_UPDATED';
          break;
        }
        default: throw new Error('Ação indisponível.');
      }
      await tx.auditLog.create({ data: { organizationId, userId: manager.userId, target: clientId, action: `CLIENT_PORTAL_${event}` } });
      return client.companyName;
    });
    if (!email || !token) return { success: true as const };
    const invitePath = `/portal/convite#${token}`;
    if (deliver) {
      try {
        const link = portalMailLink(invitePath);
        await sendPortalEmail(email, 'Convite para o Portal do cliente', `Você recebeu um convite para acompanhar ${company} no Portal do cliente. O link é individual e vale por 7 dias.\n\n${link}`);
        return { success: true as const, delivered: true };
      } catch (error) { logServerError('portal.invite.email', error); }
    }
    return { success: true as const, invitePath, delivered: false, deliveryError: deliver };
  } catch (error) {
    logServerError('portal.management.change', error);
    return { success: false as const, error: actionError(error) };
  }
}
