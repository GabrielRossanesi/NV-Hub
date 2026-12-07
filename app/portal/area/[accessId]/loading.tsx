export default function PortalLoading() {
  return <main aria-busy="true" className="customer-portal p-4 sm:p-7"><div className="mx-auto max-w-5xl space-y-4"><p role="status" className="text-sm text-foreground-muted">Carregando portal…</p>
    <div aria-hidden="true" className="h-12 w-2/5 rounded bg-surface-subtle motion-safe:animate-pulse" />
    <div aria-hidden="true" className="h-40 rounded bg-surface-subtle motion-safe:animate-pulse" /></div></main>;
}
