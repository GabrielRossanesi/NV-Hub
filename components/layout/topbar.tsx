'use client';
/* Full document navigation clears client state when the workspace changes. */
/* eslint-disable @next/next/no-location-assign-relative-destination */
import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Building2, Menu } from 'lucide-react';
import { BrandLogo } from '../ui/logo';
import ThemeToggle from '../ui/theme-toggle';
import IconButton from '../ui/icon-button';
import AppContentContainer from './app-content-container';
import AccountMenu from './account-menu';
import WorkspaceSwitcher from './workspace-switcher';
import { operationShortcuts, activeNavigationHref } from '../../lib/navigation';
import { routeAllowed } from '../../lib/access-policy';
import { selectWorkspace } from '../../app/admin/context-actions';
import { useDatabaseTenantContext } from '../../hooks/useDatabaseTenantContext';
import { useStore } from '../../lib/store';
import { isDatabaseDataMode } from '../../lib/data-mode';
import type { ShellAccount } from '../../lib/shell-account';

interface TopbarProps {
  onMenuClick: () => void; isMobileMenuOpen: boolean; menuButtonRef: React.RefObject<HTMLButtonElement | null>; workspaceName?: string; account?: ShellAccount;
}
export function Topbar({ onMenuClick, isMobileMenuOpen, menuButtonRef, workspaceName, account }: TopbarProps) {
  const pathname = usePathname();
  const { context } = useDatabaseTenantContext();
  const sandboxUser = useStore(s => s.currentUser);
  const sandboxFeatures = useStore(s => s.organizationFeatures.find(f => f.organizationId === s.currentOrganizationId));
  const [switchError, setSwitchError] = useState('');
  const [switching, setSwitching] = useState(false);
  const name = account?.name || (!isDatabaseDataMode ? sandboxUser?.name : null) || 'Minha conta';
  const items = operationShortcuts.filter(item => (!isDatabaseDataMode || !!context) && routeAllowed(item.href, isDatabaseDataMode ? context?.features : sandboxFeatures, account?.platformRole));
  const active = activeNavigationHref(pathname, items);
  const workspaceLabel = workspaceName || 'Administração NV Hub';
  const organizations = (account?.organizations ?? []).map(org => ({ ...org, planId: org.planId as 'starter' | 'pro' | 'enterprise', cnpj: '', status: 'active' as const, createdAt: '' }));
  return (
    <header className="nv-topbar relative z-30 shrink-0 border-b border-border bg-shell-topbar @container">
      <AppContentContainer className="nv-topbar-grid items-center gap-x-3 gap-y-2 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <IconButton ref={menuButtonRef} variant="ghost" size="sm" className="lg:hidden" label="Abrir menu principal" aria-expanded={isMobileMenuOpen} aria-controls="nvhub-sidebar" onClick={onMenuClick}><Menu className="h-4.5 w-4.5" aria-hidden="true" /></IconButton>
          {organizations.length > 1 && !account?.supportOrganizationId ? <div className="min-w-0 flex-1" aria-busy={switching}><WorkspaceSwitcher organizations={organizations} currentOrganization={organizations.find(org => org.id === context?.organization.id)} isCollapsed={false} canSwitch={!switching} onChange={id => {
            setSwitching(true); setSwitchError(''); void selectWorkspace(id).then(() => window.location.assign('/dashboard')).catch(() => { setSwitchError('Não foi possível alternar o workspace. Tente novamente.'); setSwitching(false); });
          }} /></div> : <>{workspaceName ? <Building2 className="hidden h-4 w-4 shrink-0 text-foreground-muted sm:block" aria-hidden="true" /> : <BrandLogo variant="monogram" size={23} label="" className="hidden shrink-0 sm:block" />}<p className="truncate text-sm font-semibold" title={workspaceLabel}>{workspaceLabel}</p></>}
        </div>
        {items.length > 0 && <nav aria-label="Atalhos da operação" className="nv-topbar-shortcuts justify-self-center rounded-lg border border-border bg-surface p-1">
          {items.map(item => <Link key={item.href} href={item.href} aria-current={active === item.href ? 'page' : undefined} className={`inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md px-3 text-label font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${active === item.href ? 'bg-primary text-primary-foreground' : 'text-foreground-secondary hover:bg-surface-subtle hover:text-foreground'}`}>{item.label}</Link>)}
        </nav>}
        <div className="nv-topbar-utilities flex items-center justify-self-end gap-2"><div className="hidden sm:block"><ThemeToggle /></div><AccountMenu name={name} email={account?.email} image={account?.image} initials={name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()} role={account?.platformRole || context?.membershipRole || 'Membro'} isAdmin={!!account?.platformRole} isCollapsed placement="topbar" onNavigate={() => {}} /></div>
      </AppContentContainer>
      {switchError && <p role="alert" className="px-4 pb-2 text-label text-danger">{switchError}</p>}
    </header>
  );
}
export default Topbar;
