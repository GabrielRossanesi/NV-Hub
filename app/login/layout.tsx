import type { ReactNode } from 'react';
import { redirectPortalAccount } from '../../lib/tenant';

export default async function LoginLayout({ children }: { children: ReactNode }) {
  await redirectPortalAccount();
  return children;
}
