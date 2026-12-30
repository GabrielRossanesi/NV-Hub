import Link from 'next/link';
import { LogoHorizontal } from '../components/ui/logo';

export default function NotFound() {
  return <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-start justify-center gap-5 px-6">
    <LogoHorizontal size="sm" />
    <h1 className="text-2xl font-semibold">404 · Página não encontrada</h1>
    <p className="text-foreground-secondary">Confira o endereço ou volte ao início.</p>
    <Link className="nv-button rounded-md bg-primary px-4 py-3 font-semibold text-primary-foreground" href="/">Voltar ao início</Link>
  </main>;
}
