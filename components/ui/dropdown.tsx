'use client';

import React, { useState, useRef, useEffect, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';
import IconButton from './icon-button';

interface DropdownItem {
  label: string;
  onClick: () => void;
  variant?: 'default' | 'danger';
  icon?: React.ReactNode;
}

interface DropdownProps {
  items: DropdownItem[];
  trigger?: React.ReactNode;
  label?: string;
}

function subscribeToMobile(callback: () => void) {
  const query = window.matchMedia('(width < 1024px)');
  query.addEventListener('change', callback);
  return () => query.removeEventListener('change', callback);
}

function getMobileSnapshot() {
  return window.matchMedia('(width < 1024px)').matches;
}

function getServerSnapshot() {
  return false;
}

export function Dropdown({ items, trigger, label = 'Abrir menu de ações' }: DropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const isMobile = useSyncExternalStore(subscribeToMobile, getMobileSnapshot, getServerSnapshot);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (isMobile) return; // The portal backdrop restores focus when dismissed.
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node) && !menuRef.current?.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen, isMobile]);

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus());
    const dismissDetachedMenu = () => {
      if (!isMobile) setIsOpen(false);
    };
    window.addEventListener('resize', dismissDetachedMenu);
    document.addEventListener('scroll', dismissDetachedMenu, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', dismissDetachedMenu);
      document.removeEventListener('scroll', dismissDetachedMenu, true);
    };
  }, [isOpen, isMobile]);

  const closeAndRestoreFocus = () => {
    setIsOpen(false);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const menuItems = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const currentIndex = menuItems.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'Escape') {
      event.preventDefault();
      closeAndRestoreFocus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      menuItems.at(event.key === 'Home' ? 0 : -1)?.focus();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      menuItems[(currentIndex + 1) % menuItems.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      menuItems[(currentIndex - 1 + menuItems.length) % menuItems.length]?.focus();
    } else if (isMobile && event.key === 'Tab' && menuItems.length > 0) {
      event.preventDefault();
      menuItems[(currentIndex + (event.shiftKey ? -1 : 1) + menuItems.length) % menuItems.length]?.focus();
    }
  };

  const desktopPosition = !isMobile && anchor && isOpen
    ? {
        right: Math.max(8, window.innerWidth - anchor.right),
        ...(window.innerHeight - anchor.bottom >= items.length * 36 + 16
          ? { top: anchor.bottom + 4 }
          : { bottom: window.innerHeight - anchor.top + 4 }),
      }
    : undefined;

  const menu = (
    <div
      ref={menuRef}
      role="menu"
      aria-label={label}
      onKeyDown={handleMenuKeyDown}
      style={desktopPosition}
      className={`nv-action-menu z-[70] w-48 rounded-lg border border-border bg-surface-elevated py-1 shadow-elevated ${isMobile ? 'absolute' : 'fixed'}`}
    >
      {items.map((item, index) => (
        <button
          key={index}
          type="button"
          role="menuitem"
          onClick={() => {
            triggerRef.current?.focus();
            item.onClick();
            setIsOpen(false);
          }}
          className={`flex h-9 w-full items-center px-3 text-body-small transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/30 ${
            item.variant === 'danger' ? 'text-danger font-medium' : 'text-foreground'
          }`}
        >
          {item.icon && <span className="mr-2.5 h-4 w-4 flex items-center justify-center">{item.icon}</span>}
          {item.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="relative inline-block text-left" ref={dropdownRef}>
      <IconButton
        ref={triggerRef}
        variant="ghost"
        size="sm"
        className="h-8 w-8 rounded-md"
        label={label}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={event => {
          setAnchor(event.currentTarget.getBoundingClientRect());
          setIsOpen(!isOpen);
        }}
      >
        {trigger || <MoreVertical className="h-4 w-4" aria-hidden="true" />}
      </IconButton>

      {isOpen && (isMobile ? createPortal(
        <div role="dialog" aria-modal="true" aria-label={label} className="nv-mobile-actions fixed inset-0 z-[70]">
          <div className="absolute inset-0 bg-black/40" aria-hidden="true" data-interactive="true" onClick={closeAndRestoreFocus} />
          {menu}
        </div>,
        document.body,
      ) : createPortal(menu, document.body))}
    </div>
  );
}

export default Dropdown;
