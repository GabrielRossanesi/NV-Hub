import type { Metadata } from 'next';
import PortalView from './portal-view';

export const metadata: Metadata = { title: 'Portal do cliente | NV Hub', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export default function PortalPage() { return <PortalView />; }
