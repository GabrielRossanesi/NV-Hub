export function isPrivilegedRole(role: string | null | undefined) {
  return role === 'operator' || role === 'platform_admin';
}

export function platformMfaVerified(account: { twoFactorEnabled?: boolean }, session: { mfaVerified?: boolean | null }) {
  return account.twoFactorEnabled === true && session.mfaVerified === true;
}

export const mfaVerificationPaths = new Set(['/two-factor/verify-totp', '/two-factor/verify-backup-code']);
