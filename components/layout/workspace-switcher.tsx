import { choiceLabel } from '../../lib/choice-label';
import React from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { Organization } from '../../types';
import useSidebarMenu from './use-sidebar-menu';

interface WorkspaceSwitcherProps {
  organizations: Organization[];
  currentOrganization?: Organization;
  isCollapsed: boolean;
  canSwitch: boolean;
  onChange: (organizationId: string) => void;
}

function getInitials(name?: string) {
  return name
    ?.split(' ')
    .filter(word => /^[A-Za-zÀ-ÿ0-9]/.test(word))
    .map(word => word[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'NV';
}

export function WorkspaceSwitcher({
  organizations,
  currentOrganization,
  isCollapsed,
  canSwitch,
  onChange,
}: WorkspaceSwitcherProps) {
  const { isOpen, rootRef, triggerRef, menuRef, menuId, close, toggle, onBlur, onMenuKeyDown, onTriggerKeyDown } = useSidebarMenu();
  const name = currentOrganization?.name || 'Workspace indisponível';
  const initials = getInitials(currentOrganization?.name);

  const content = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface-subtle text-label font-semibold text-foreground-secondary" aria-hidden="true">
        {initials}
      </span>
      <span className={`nv-sidebar-workspace-copy min-w-0 flex-1 ${isCollapsed ? 'sr-only' : ''}`}>
        <span className="block truncate text-body-small font-semibold text-foreground">{name}</span>
        {currentOrganization && <span className="block text-caption text-foreground-muted">Plano {currentOrganization.planId}</span>}
      </span>
    </>
  );
  const classes = 'nv-sidebar-workspace-control flex w-full min-w-0 items-center gap-2.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-left';

  if (!canSwitch) {
    return <div className={classes} title={name}>{content}</div>;
  }

  return (
    <div ref={rootRef} className="relative" onBlur={onBlur}>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-controls={isOpen ? menuId : undefined}
        aria-label={`Alternar workspace. Atual: ${name}`}
        title={name}
        onClick={toggle}
        onKeyDown={onTriggerKeyDown}
        className={`${classes} transition-colors hover:border-border-strong hover:bg-surface-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}
      >
        {content}
        <ChevronDown className={`nv-sidebar-expanded-only h-3.5 w-3.5 shrink-0 text-foreground-muted transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          id={menuId}
          ref={menuRef}
          role="menu"
          aria-label="Selecionar workspace"
          onKeyDown={onMenuKeyDown}
          className={`absolute z-50 max-h-[min(18rem,50dvh)] min-w-56 overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface-elevated p-1.5 shadow-elevated ${
            isCollapsed ? 'left-full top-0 ml-2' : 'inset-x-0 top-full mt-2'
          }`}
        >
          {organizations.map(organization => {
            const isCurrent = organization.id === currentOrganization?.id;
            return (
              <button
                key={organization.id}
                type="button"
                role="menuitemradio"
                aria-checked={isCurrent}
                tabIndex={-1}
                title={choiceLabel(organization.name, organization.id)}
                onClick={() => {
                  onChange(organization.id);
                  close(true);
                }}
                className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
                  isCurrent ? 'bg-primary-subtle text-primary' : 'text-foreground-secondary hover:bg-surface-subtle hover:text-foreground'
                }`}
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-[0.625rem] font-bold">
                  {getInitials(organization.name)}
                </span>
                <span className="min-w-0 flex-1 wrap-anywhere text-body-small font-medium">{choiceLabel(organization.name, organization.id)}</span>
                {isCurrent && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default WorkspaceSwitcher;
