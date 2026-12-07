import Link from 'next/link';
import type { CSSProperties } from 'react';
import type { PortalAccess } from '../../lib/portal-access';
import { portalModules, portalPath, type PortalModule } from '../../lib/portal-policy';
import { PortalSignOut, PortalVisit } from './portal-forms';

export type ShellAccess = Pick<PortalAccess, 'id' | 'grants'> & { client: Pick<PortalAccess['client'], 'companyName' | 'organization'> };

export default function PortalShell({ access, section, children, preview }: { access: ShellAccess; section?: string; children: React.ReactNode; preview?: boolean }) {
  const { client, grants } = access;
  const brand = client.organization.portalBrand;
  const style = { '--portal-accent': brand?.primary ?? '#7555ba', '--portal-secondary': brand?.secondary ?? '#ddd3f1' } as CSSProperties;
  const links: { id: PortalModule | 'conta' | 'avisos' | ''; label: string }[] = [
    { id: '', label: 'Visão geral' }, ...grants.reads.map(id => ({ id, label: portalModules[id] })), { id: 'avisos', label: 'Notificações' }, { id: 'conta', label: 'Minha conta' },
  ];
  return <div className="customer-portal portal-brand-rule lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]" style={style}>
    <a href="#portal-conteudo" className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-surface focus:p-3 portal-no-print">Ir para o conteúdo</a>
    {!preview && <PortalVisit key={access.id} id={access.id} />}
    <aside className="portal-no-print min-w-0 border-b border-border bg-surface lg:border-r lg:border-b-0">
      <div className="flex items-start justify-between gap-3 px-4 pt-4 pb-3 lg:block lg:px-5 lg:pt-7">
        <div className="min-w-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {brand?.logo && <img src={brand.logo} alt="" className="mb-2 size-10 rounded object-contain" />}
          <p className="break-words text-lg leading-tight font-semibold">{brand?.name || client.organization.name}</p>
          <p className="mt-1 break-words text-sm text-foreground-muted">{client.companyName}</p>
        </div>
        {!preview && <div className="shrink-0 lg:hidden"><PortalSignOut /></div>}
      </div>
      <nav aria-label="Menu do portal" className="portal-nav portal-scroll flex gap-1 overflow-x-auto px-3 pb-3 lg:mt-5 lg:grid lg:overflow-visible lg:px-3">
        {links.map(({ id, label }) => preview ? <span key={id} className="shrink-0 rounded px-3 py-2 text-sm">{label}</span> :
          <Link key={id} prefetch={false} aria-current={(section || '') === id ? 'page' : undefined} href={portalPath(access.id, id || undefined)} className="shrink-0 rounded px-3 py-2 text-sm font-medium hover:bg-surface-subtle">{label}</Link>)}
      </nav>
      <div className="hidden space-y-3 border-t border-border px-5 py-4 lg:block">
        {!preview && <><Link href="/portal/area?escolher=1" className="block text-sm font-medium text-primary hover:underline">Trocar cliente</Link><PortalSignOut /></>}
        {brand?.contact && <p className="break-words text-sm text-foreground-muted">{brand.contact}</p>}
        {(brand?.showSignature ?? true) && <p className="text-xs text-foreground-muted">Powered by NV Hub</p>}
      </div>
    </aside>
    <main id="portal-conteudo" className="portal-print-content mx-auto w-full min-w-0 max-w-7xl space-y-5 px-4 py-5 sm:px-7 sm:py-7" tabIndex={-1}>
      {preview && <p className="portal-no-print rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium">Prévia para a equipe · somente leitura</p>}
      {children}
      {brand?.contact && <p className="portal-no-print break-words text-sm text-foreground-muted lg:hidden">{brand.contact}</p>}
    </main>
  </div>;
}
