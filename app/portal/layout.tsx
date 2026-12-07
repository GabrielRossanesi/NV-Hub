import type { Metadata } from 'next';
import './portal.css';

export const metadata: Metadata = { title: 'Portal do cliente | NV Hub', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return children;
}
