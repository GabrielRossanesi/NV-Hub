import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { organization, twoFactor } from 'better-auth/plugins';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { logServerError } from './action-errors';
import prisma from './prisma';
import { maxPasswordLength, minPasswordLength, portalMinPasswordLength } from './password-policy';
import { mfaVerificationPaths } from './platform-security';
import { trustedClientIpHeaders } from './rate-limit';
import { portalMailConfigured, portalMailLink, sendPortalEmail } from './portal-mail';

if (!process.env.BETTER_AUTH_SECRET) {
  console.error("FATAL: BETTER_AUTH_SECRET não está definida.");
}

if (!process.env.DATABASE_URL) {
  console.error("FATAL: DATABASE_URL não está definida.");
}

if (!process.env.BETTER_AUTH_URL) {
  console.error("FATAL: BETTER_AUTH_URL não está definida.");
}

if (!process.env.NEXT_PUBLIC_APP_URL) {
  console.warn("WARNING: NEXT_PUBLIC_APP_URL não está definida.");
}

const authOptions = {
  database: prismaAdapter(prisma, {
    provider: 'postgresql',
  }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
  trustedOrigins: [process.env.BETTER_AUTH_URL, process.env.NEXT_PUBLIC_APP_URL].filter((origin): origin is string => Boolean(origin)),
  advanced: { ipAddress: { ipAddressHeaders: trustedClientIpHeaders } },
  rateLimit: { enabled: true, storage: 'database' },
  user: { additionalFields: { portalOnly: { type: 'boolean', required: false, defaultValue: false, input: false } } },
  session: { additionalFields: { supportOrganizationId: { type: 'string', required: false, input: false }, supportPreviousOrganizationId: { type: 'string', required: false, input: false }, mfaVerified: { type: 'boolean', required: false, defaultValue: false, input: false } } },
  disabledPaths: ['/two-factor/disable', '/two-factor/get-totp-uri', '/two-factor/send-otp', '/two-factor/verify-otp'],
  databaseHooks: {
    verification: { create: { async before(verification) {
      if (!verification.identifier.startsWith('reset-password:')) return;
      const user = await prisma.user.findFirst({ where: { id: verification.value, portalOnly: true, disabledAt: null, platformRole: null }, select: { id: true } });
      if (!user || !portalMailConfigured()) return false;
    } } },
    session: {
      create: {
        async before(session, context) {
          const account = await prisma.user.findUnique({ where: { id: session.userId }, select: { disabledAt: true } });
          if (!account || account.disabledAt) throw new APIError('FORBIDDEN', { message: 'Conta indisponível.' });
          return { data: { ...session, mfaVerified: mfaVerificationPaths.has(context?.path ?? '') } };
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (context) => {
      if (mfaVerificationPaths.has(context.path) && context.body) context.body.trustDevice = false;
    }),
    after: createAuthMiddleware(async (context) => {
      if (isAPIError(context.context.returned)) return;
      const account = context.context.newSession ?? context.context.session;
      if (!account) return;
      const actions: Record<string, string> = { '/sign-in/email': 'SESSION_STARTED', '/sign-out': 'SIGNED_OUT', '/two-factor/enable': 'MFA_ENROLLMENT_STARTED', '/change-password': 'PASSWORD_CHANGED', '/revoke-other-sessions': 'OTHER_SESSIONS_REVOKED' };
      const action = mfaVerificationPaths.has(context.path) ? 'MFA_VERIFIED' : actions[context.path];
      if (!action) return;
      try {
        await prisma.$transaction(async tx => {
          const live = await tx.session.findFirst({ where: { id: account.session.id, userId: account.user.id } });
          if (action === 'SESSION_STARTED' && !live) return;
          if (action === 'MFA_VERIFIED') await tx.session.updateMany({ where: { id: account.session.id, userId: account.user.id }, data: { mfaVerified: true } });
          if (action === 'PASSWORD_CHANGED') await tx.user.update({ where: { id: account.user.id }, data: { passwordChangedAt: new Date() } });
          await tx.personalEvent.create({ data: { userId: account.user.id, action } });
        });
      } catch (error) { logServerError('account.security-event', error); }
    }),
  },
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    disableSignUp: true,
    minPasswordLength,
    maxPasswordLength,
    resetPasswordTokenExpiresIn: 1800,
    revokeSessionsOnPasswordReset: true,
    async sendResetPassword({ user, token }) {
      try {
        const link = portalMailLink(`/portal/redefinir#${encodeURIComponent(token)}`);
        await sendPortalEmail(user.email, 'Redefinição de senha do NV Hub', `Defina uma nova senha para o Portal do cliente em até 30 minutos.\n\n${link}\n\nSe você não solicitou a troca, ignore esta mensagem.`);
      } catch (error) { logServerError('portal.password-email', error); }
    },
  },
  plugins: [
    twoFactor({ issuer: 'NV Hub', trustDeviceMaxAge: 0 }),
    organization({
      allowUserToCreateOrganization: false,
    }),
  ],
} satisfies BetterAuthOptions;

export const auth = betterAuth(authOptions);

// Only the portal server action uses this instance, with the same database and reset tokens.
const portalResetAuth = betterAuth({
  ...authOptions,
  emailAndPassword: { ...authOptions.emailAndPassword, minPasswordLength: portalMinPasswordLength },
});

export async function resetPortalCredential(token: string, newPassword: string) {
  await portalResetAuth.api.resetPassword({ body: { token, newPassword } });
}
