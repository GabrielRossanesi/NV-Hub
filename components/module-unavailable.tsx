import Link from 'next/link';

export default function ModuleUnavailable({ title, description }: { title: string; description?: string }) {
  return <section className="space-y-4 p-6" aria-labelledby="module-title">
    <h1 id="module-title" className="text-2xl font-semibold text-foreground">{title}</h1>
    <div className="rounded-xl border border-border bg-surface p-6">
      <h2 className="font-semibold">Módulo indisponível no ambiente real</h2>
      <p className="mt-2 text-sm text-muted-foreground">{description || 'A persistência e as integrações deste módulo ainda estão em implementação. Os controles estarão disponíveis após a conclusão e validação do backend.'}</p>
      <Link href="/dashboard" className="mt-4 inline-block text-sm font-medium underline">Voltar ao dashboard</Link>
    </div>
  </section>;
}
