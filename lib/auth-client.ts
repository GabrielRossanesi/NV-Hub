import { createAuthClient } from 'better-auth/react';
import { twoFactorClient } from 'better-auth/client/plugins';

export const authClient = createAuthClient({
  plugins: [twoFactorClient()],
  // baseURL is omitted to dynamically resolve relative paths against the window's origin.
  // This supports localhost, production, and preview domains out-of-the-box.
});

export const { signIn, signOut, useSession } = authClient;
