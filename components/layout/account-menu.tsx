import React, { useRef, useState } from 'react';
import Link from 'next/link';
import { LogOut, MoreHorizontal, Settings } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { signOut } from '../../lib/auth-client';
import { isDatabaseDataMode } from '../../lib/data-mode';
import useSidebarMenu from './use-sidebar-menu';

interface AccountMenuProps {
  name: string;
  role: string;
  initials: string;
  isAdmin: boolean;
  isCollapsed: boolean;
  onNavigate: () => void;
}

export function AccountMenu({
  name,
  role,
  initials,
  isAdmin,
  isCollapsed,
  onNavigate,
}: AccountMenuProps) {
  const router = useRouter();
  const { isOpen, rootRef, triggerRef, menuRef, menuId, close, toggle, onBlur, onMenuKeyDown, onTriggerKeyDown } = useSidebarMenu();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const logoutInProgress = useRef(false);

  const handleLogout = async () => {
    if (logoutInProgress.current) return;
    logoutInProgress.current = true;
    setIsSigningOut(true);
    setLogoutError(false);
    try {
      if (isDatabaseDataMode) {
        const result = await signOut();
        if (result.error) throw result.error;
      }
      close();
      router.push('/login');
    } catch {
      setLogoutError(true);
    } finally {
      logoutInProgress.current = false;
      setIsSigningOut(false);
    }
  };

  return (
    <div ref={rootRef} className="relative" onBlur={onBlur}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={isOpen ? menuId : undefined}
        aria-label={`Abrir menu da conta de ${name}`}
        title={isCollapsed ? name : undefined}
        onClick={toggle}
        onKeyDown={onTriggerKeyDown}
        className={`group flex w-full items-center rounded-lg border border-transparent text-left transition-[background-color,border-color] hover:border-border hover:bg-surface/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 ${
          isCollapsed ? 'h-12 justify-center px-0' : 'min-h-13 gap-2.5 px-2.5 py-2'
        }`}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-label font-semibold text-foreground">
          {initials}
        </span>
        {!isCollapsed && (
          <>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-body-small font-semibold text-foreground">{name}</span>
                {isAdmin && <span className="rounded-sm bg-primary-subtle px-1 py-0.5 text-[0.5625rem] font-bold uppercase tracking-wide text-primary">Admin</span>}
              </span>
              <span className="mt-0.5 block truncate text-[0.625rem] text-foreground-muted">{role}</span>
            </span>
            <MoreHorizontal className="h-4 w-4 shrink-0 text-foreground-muted transition-colors group-hover:text-foreground" aria-hidden="true" />
          </>
        )}
      </button>

      {isOpen && (
        <div
          id={menuId}
          ref={menuRef}
          role="menu"
          aria-label="Menu da conta"
          onKeyDown={onMenuKeyDown}
          className={`absolute z-50 min-w-52 overflow-hidden rounded-lg border border-border bg-surface-elevated p-1.5 shadow-elevated ${
            isCollapsed ? 'bottom-0 left-full ml-2' : 'inset-x-0 bottom-full mb-2'
          }`}
        >
          <div className="border-b border-border px-2.5 pb-2 pt-1.5">
            <p className="truncate text-body-small font-semibold text-foreground">{name}</p>
            <p className="mt-0.5 truncate text-caption text-foreground-muted">{role}</p>
          </div>
          <div className="pt-1.5">
            <Link
              href="/configuracoes"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                close();
                onNavigate();
              }}
              className="flex h-9 items-center gap-2.5 rounded-md px-2.5 text-body-small font-medium text-foreground-secondary transition-colors hover:bg-surface-subtle hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
              Configurações
            </Link>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-disabled={isSigningOut}
              onClick={handleLogout}
              className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-body-small font-medium text-danger transition-colors hover:bg-danger-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/30"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              {isSigningOut ? 'Saindo da conta…' : 'Sair da conta'}
            </button>
            {logoutError && <p role="alert" className="px-2.5 py-2 text-label text-danger">Não foi possível sair. Tente novamente.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export default AccountMenu;
