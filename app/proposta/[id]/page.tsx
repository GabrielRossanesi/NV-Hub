import { notFound } from 'next/navigation';
import { isDatabaseDataMode } from '../../../lib/data-mode';
import SandboxPage from './SandboxPage';
export default function Page() {
  if (isDatabaseDataMode) notFound();
  return <SandboxPage />;
}
