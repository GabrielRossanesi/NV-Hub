import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { organization, twoFactor } from 'better-auth/plugins';
import { APIError, createAuthMiddleware, isAPIError } from 'better-auth/api';
import { logServerError } from './action-errors';
import prisma from './prisma';
import { maxPasswordLength, minPasswordLength } from './password-policy';
import { mfaVerificationPaths } from './platform-security';
import { trustedClientIpHeaders } from './rate-limit';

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

export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: 'postgresql',
  }),
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL,
  trustedOrigins: [process.env.BETTER_AUTH_URL, process.env.NEXT_PUBLIC_APP_URL].filter((origin): origin is string => Boolean(origin)),
  advanced: { ipAddress: { ipAddressHeaders: trustedClientIpHeaders } },
  rateLimit: { enabled: true, storage: 'database' },
  session: { additionalFields: { supportOrganizationId: { type: 'string', required: false, input: false }, supportPreviousOrganizationId: { type: 'string', required: false, input: false }, mfaVerified: { type: 'boolean', required: false, defaultValue: false, input: false } } },
  disabledPaths: ['/two-factor/disable', '/two-factor/get-totp-uri', '/two-factor/send-otp', '/two-factor/verify-otp'],
  databaseHooks: {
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
  },
  plugins: [
    twoFactor({ issuer: 'NV Hub', trustDeviceMaxAge: 0 }),
    organization({
      allowUserToCreateOrganization: false,
    }),
  ],
});
