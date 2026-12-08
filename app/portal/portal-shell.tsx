import { Bell, ChartLine, CircleUserRound, FileText, Globe, LayoutDashboard, Megaphone, Users, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { BrandLogo } from '../../components/ui/logo';
import type { PortalAccess } from '../../lib/portal-access';
import { portalModules, portalPath, type PortalModule } from '../../lib/portal-policy';
import { PortalSignOut, PortalVisit } from './portal-forms';

export type ShellAccess = Pick<PortalAccess, 'id' | 'grants'> & { client: Pick<PortalAccess['client'], 'companyName' | 'organization'> };
type NavigationId = PortalModule | 'conta' | 'avisos' | '';
const navigationIcons = {
  '': LayoutDashboard, leads: Users, social: Megaphone, meta: ChartLine, google: ChartLine,
  sites: Globe, reports: FileText, avisos: Bell, conta: CircleUserRound,
} satisfies Record<NavigationId, LucideIcon>;

export default function PortalShell({ access, section, children, preview }: { access: ShellAccess; section?: string; children: React.ReactNode; preview?: boolean }) {
  const { client, grants } = access;
  const brand = client.organization.portalBrand;
  const showSignature = brand?.showSignature ?? true;
  const style = { '--portal-accent': brand?.primary ?? '#5b32c4', '--portal-secondary': brand?.secondary ?? '#ded3f5' } as CSSProperties;
  const links: { id: NavigationId; label: string }[] = [
    { id: '', label: 'Visão geral' }, ...grants.reads.map(id => ({ id, label: portalModules[id] })), { id: 'avisos', label: 'Notificações' }, { id: 'conta', label: 'Minha conta' },
  ];
  return <div className="customer-portal portal-shell" style={style}>
    <a href="#portal-conteudo" className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-surface focus:p-3 portal-no-print">Ir para o conteúdo</a>
    {!preview && <PortalVisit key={access.id} id={access.id} />}
    <aside className="portal-no-print portal-rail">
      {showSignature && <BrandLogo variant="monogram" theme="mono-white" size={270} label="" className="portal-rail-mark" />}
      <header className="portal-rail-top">
        <div className="portal-identity">
          {(brand?.logo || showSignature) && <span className="portal-identity-mark">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {brand?.logo ? <img src={brand.logo} alt="" className="size-8 object-contain" /> : <BrandLogo variant="monogram" theme="mono-white" size={27} />}
          </span>}
          <div className="min-w-0">
            <p className="break-words text-base leading-tight font-semibold">{client.companyName}</p>
            <p className="portal-organization mt-1 break-words text-xs leading-snug">{brand?.name || client.organization.name}</p>
          </div>
        </div>
        {!preview && <div className="portal-mobile-actions"><PortalSignOut /></div>}
      </header>
      <nav aria-label="Menu do portal" className="portal-nav">
        {links.map(({ id, label }) => {
          const Icon = navigationIcons[id];
          const item = <><Icon size={17} aria-hidden="true" />{label}</>;
          return preview ? <span key={id} className="portal-nav-item">{item}</span> :
            <Link key={id} prefetch={false} aria-current={(section || '') === id ? 'page' : undefined}
              href={portalPath(access.id, id || undefined)} className="portal-nav-item">{item}</Link>;
        })}
      </nav>
      <div className="portal-rail-actions">
        {!preview && <div className="flex flex-wrap items-center justify-between gap-2"><Link href="/portal/area?escolher=1" className="text-sm font-medium hover:underline">Trocar cliente</Link><PortalSignOut /></div>}
        {brand?.contact && <p className="break-words text-sm">{brand.contact}</p>}
        {showSignature && <p className="text-xs">Powered by NV Hub</p>}
      </div>
    </aside>
    <main id="portal-conteudo" className="portal-print-content mx-auto w-full min-w-0 max-w-7xl space-y-5 px-4 py-5 sm:px-7 sm:py-7" tabIndex={-1}>
      {preview && <p className="portal-no-print rounded-md border border-border bg-surface px-4 py-2 text-sm font-medium">Prévia para a equipe · somente leitura</p>}
      {children}
      {brand?.contact && <p className="portal-no-print portal-mobile-details break-words text-sm text-foreground-muted">{brand.contact}</p>}
    </main>
  </div>;
}
