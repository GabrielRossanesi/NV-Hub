import Link from 'next/link';
import Logo from '../../components/ui/logo';
import { PortalAuthForm } from './portal-forms';

const copy = { login: 'Entrar no portal', invite: 'Aceitar convite', recovery: 'Recuperar senha', reset: 'Redefinir senha' };

export default function PortalAuthPage({ mode }: { mode: keyof typeof copy }) {
  return <main className="customer-portal grid place-items-center px-4 py-10">
    <section className="portal-card portal-brand-rule w-full max-w-md space-y-6 !p-6 sm:!p-8">
      <Logo theme="light" />
      <h1 className="text-3xl font-semibold tracking-tight">{copy[mode]}</h1>
      <PortalAuthForm mode={mode} />
      <div className="flex flex-wrap gap-4 border-t border-border pt-4 text-sm font-medium text-primary">
        {mode !== 'login' && <Link href="/portal/entrar" className="hover:underline">Já tenho conta</Link>}
        {(mode === 'login' || mode === 'reset') && <Link href="/portal/recuperar" className="hover:underline">Recuperar senha</Link>}
      </div>
    </section>
  </main>;
}
