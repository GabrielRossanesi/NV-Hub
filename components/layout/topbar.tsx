'use client';

import React from 'react';
import { Building2, Menu } from 'lucide-react';
import ThemeToggle from '../ui/theme-toggle';
import IconButton from '../ui/icon-button';
import AppContentContainer from './app-content-container';

interface TopbarProps {
  onMenuClick: () => void;
  isMobileMenuOpen: boolean;
  menuButtonRef: React.RefObject<HTMLButtonElement | null>;
  workspaceName?: string;
}

export function Topbar({
  onMenuClick,
  isMobileMenuOpen,
  menuButtonRef,
  workspaceName,
}: TopbarProps) {
  const workspaceLabel = workspaceName || 'NV Hub';

  return (
    <header className="nv-topbar relative z-30 h-[4.25rem] shrink-0 border-b border-border bg-shell-topbar">
      <AppContentContainer className="flex h-full items-center gap-3 lg:gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
          <IconButton
            ref={menuButtonRef}
            variant="ghost"
            size="sm"
            className="rounded-md text-foreground-secondary lg:hidden"
            label="Abrir menu principal"
            aria-expanded={isMobileMenuOpen}
            aria-controls="nvhub-sidebar"
            onClick={onMenuClick}
          >
            <Menu className="h-4.5 w-4.5" aria-hidden="true" />
          </IconButton>

          <Building2 className="hidden h-4 w-4 shrink-0 text-foreground-muted lg:block" aria-hidden="true" />
          <p className="truncate text-sm font-semibold text-foreground" title={workspaceLabel}>{workspaceLabel}</p>
        </div>

        <div className="ml-auto flex shrink-0 items-center">
          <ThemeToggle />
        </div>
      </AppContentContainer>
    </header>
  );
}

export default Topbar;
