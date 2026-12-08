'use server';

import { isAPIError } from 'better-auth/api';
import { hashPassword } from 'better-auth/crypto';
import { actionError, logServerError } from '../../lib/action-errors';
import { auth, resetPortalCredential } from '../../lib/auth';
import { portalHash } from '../../lib/client-portal';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { portalPasswordLengthHint, validPortalPasswordLength } from '../../lib/password-policy';
import { activePortalClient, getPortalSession, portalFeatures, portalIdentity } from '../../lib/portal-access';
import { portalMailConfigured } from '../../lib/portal-mail';
import { portalEmail, portalText } from '../../lib/portal-policy';
import prisma from '../../lib/prisma';
import { checkRateLimit, getClientIp } from '../../lib/rate-limit';
import { serializable } from '../../lib/transaction';

const inviteError = 'O convite está inválido ou expirou. Solicite um novo link à equipe.';
const resetTokenPattern = /^[a-z0-9_-]{20,80}$/i;

export async function acceptPortalInvite(input: { token: string; name: string; password: string }) {
  try {
    if (!isDatabaseDataMode || typeof input?.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(input.token)) throw new Error(inviteError);
    if (!(await checkRateLimit(`portal-invite:${await getClientIp()}`, 12, 600_000)).allowed) throw new Error('Aguarde alguns minutos e tente novamente.');
    const session = await getPortalSession();
    const name = portalText(input.name, 160);
    const password = input.password || '';
    let hashed: string | undefined;
    if (password) {
      if (typeof password !== 'string' || !validPortalPasswordLength(password)) throw new Error(portalPasswordLengthHint);
      hashed = await hashPassword(password);
    }
    await serializable(async tx => {
      const invite = await tx.clientPortalAccess.findFirst({
        where: { inviteHash: portalHash(input.token), status: 'pending', inviteExpiresAt: { gt: new Date() }, client: activePortalClient },
        select: { id: true, email: true, organizationId: true, clientId: true, client: { select: { organization: { select: { planId: true, features: { select: { clients: true, publications: true } } } } } } },
      });
      if (!invite || !portalFeatures(invite.client.organization).clients) throw new Error(inviteError);
      let user = await tx.user.findUnique({ where: { email: invite.email }, select: { id: true, portalOnly: true, disabledAt: true, emailVerified: true, platformRole: true } });
      if (user) {
        if (!user.portalOnly || user.disabledAt || !user.emailVerified || user.platformRole) throw new Error(inviteError);
        const live = session?.user.id === user.id && await tx.session.findFirst({ where: { id: session.session.id, userId: user.id, expiresAt: { gt: new Date() } }, select: { id: true } });
        if (!live) return { signIn: true } as const;
      } else {
        if (session) throw new Error('Saia da conta atual antes de criar outra conta.');
        if (!name || !hashed) throw new Error('Informe seu nome e crie uma senha.');
        user = await tx.user.create({ data: { name, email: invite.email, portalOnly: true, emailVerified: true, passwordChangedAt: new Date() } });
        await tx.account.create({ data: { userId: user.id, accountId: user.id, providerId: 'credential', password: hashed } });
      }
      await tx.clientPortalAccess.update({ where: { id: invite.id }, data: { userId: user.id, status: 'active', inviteHash: null, inviteExpiresAt: null } });
      await tx.auditLog.create({ data: { organizationId: invite.organizationId, userId: user.id, target: invite.clientId, action: 'CLIENT_PORTAL_INVITE_ACCEPTED' } });
      return { signIn: false } as const;
    }).then(result => { if (result.signIn) throw new Error('Entre com o e-mail convidado e abra o link novamente.'); });
    return { success: true as const };
  } catch (error) {
    logServerError('portal.invite.accept', error);
    return { success: false as const, error: actionError(error) };
  }
}

export async function requestPortalPassword(form: FormData) {
  try {
    if (!isDatabaseDataMode || !portalMailConfigured()) return { success: false as const, error: 'A recuperação por e-mail está indisponível. Fale com a equipe que presta seu serviço.' };
    const email = portalEmail(form.get('email'));
    const [ip, address] = await Promise.all([
      checkRateLimit(`portal-reset:${await getClientIp()}`, 12, 900_000), checkRateLimit(`portal-reset-email:${email}`, 4, 3600_000),
    ]);
    if (ip.allowed && address.allowed) await auth.api.requestPasswordReset({ body: { email, redirectTo: '/portal/redefinir' } });
    return { success: true as const };
  } catch (error) {
    logServerError('portal.password.request', error);
    return { success: false as const, error: actionError(error) };
  }
}

export async function checkPortalResetLink(token: string) {
  if (!isDatabaseDataMode || typeof token !== 'string' || !resetTokenPattern.test(token)) return { status: 'invalid' } as const;
  try {
    if (!(await checkRateLimit(`portal-reset-check:${await getClientIp()}`, 30, 60_000)).allowed) {
      return { status: 'unavailable' } as const;
    }
    const verification = await prisma.verification.findFirst({ where: { identifier: `reset-password:${token}` },
      orderBy: { createdAt: 'desc' }, select: { expiresAt: true } });
    const expiresIn = verification ? verification.expiresAt.getTime() - Date.now() : 0;
    return expiresIn > 0 ? { status: 'ready', expiresIn } as const : { status: 'invalid' } as const;
  } catch (error) {
    logServerError('portal.password.check-link', error);
    return { status: 'unavailable' } as const;
  }
}

export async function resetPortalPassword(token: string, password: string) {
  if (!isDatabaseDataMode || typeof token !== 'string' || !resetTokenPattern.test(token)) {
    return { success: false, invalidLink: true } as const;
  }
  try {
    if (typeof password !== 'string' || !validPortalPasswordLength(password)) throw new Error(portalPasswordLengthHint);
    if (!(await checkRateLimit(`portal-password-change:${await getClientIp()}`, 10, 900_000)).allowed) throw new Error('Aguarde alguns minutos e tente novamente.');
    await resetPortalCredential(token, password);
    return { success: true as const };
  } catch (error) {
    if (isAPIError(error) && (error.body?.code === 'INVALID_TOKEN' || error.body?.code === 'USER_NOT_FOUND')) {
      return { success: false, invalidLink: true } as const;
    }
    logServerError('portal.password.reset', error);
    return { success: false as const, error: actionError(error, 'Não foi possível redefinir a senha. Tente novamente.') };
  }
}

export async function updatePortalProfile(input: { name: string; phone: string; version: number }) {
  try {
    const session = await getPortalSession();
    if (!session) throw new Error('Entre novamente.');
    const name = portalText(input.name, 160), phone = portalText(input.phone, 32);
    if (!name || !Number.isSafeInteger(input.version)) throw new Error('Confira os dados do perfil.');
    await serializable(async tx => {
      const updated = await tx.user.updateMany({ where: { id: session.user.id, ...portalIdentity, profileVersion: input.version,
        sessions: { some: { id: session.session.id, expiresAt: { gt: new Date() } } },
        portalAccesses: { some: { status: 'active', client: activePortalClient } } },
        data: { name, phone: phone || null, profileVersion: { increment: 1 } } });
      if (!updated.count) throw new Error('Seu perfil mudou em outra sessão ou o acesso foi encerrado. Atualize a página.');
      await tx.personalEvent.create({ data: { userId: session.user.id, action: 'PORTAL_PROFILE_UPDATED' } });
    });
    return { success: true as const };
  } catch (error) { return { success: false as const, error: actionError(error) }; }
}

export async function updatePortalProfileForm(form: FormData) {
  return updatePortalProfile({ name: String(form.get('name') ?? ''), phone: String(form.get('phone') ?? ''), version: Number(form.get('version')) });
}
