'use client';
import { LogoHorizontal } from '../components/ui/logo';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <section className="space-y-4 p-6" role="alert">
    <LogoHorizontal size="sm" />
    <h1 className="text-xl font-semibold">Não foi possível carregar esta página</h1>
    <p>Verifique sua conexão e tente novamente. Se o problema continuar, contate o administrador.</p>
    <button className="rounded-md border border-border px-4 py-2" onClick={reset}>Tentar novamente</button>
  </section>;
}
