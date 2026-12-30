'use client';

import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import IconButton from './icon-button';
import { useMounted } from '../../hooks/useMounted';
import Notifications from './notifications';
import { registerNotificationDialog } from '../../lib/notifications';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'wide';
}

export function Modal({ isOpen, onClose, title, description, children, footer, size = 'md' }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();
  const descriptionId = useId();
  const mounted = useMounted();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen || !mounted) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    const dialog = dialogRef.current;
    const unregisterNotifications = registerNotificationDialog(titleId);
    const focusableSelector = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('dialog[open]') ||
          Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).at(-1) !== dialog) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab' || !dialog) return;

      const focusableElements = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
        .filter(element => element.tabIndex >= 0 && element.getClientRects().length > 0);
      const first = focusableElements[0];
      const last = focusableElements[focusableElements.length - 1];

      if (focusableElements.length === 0 || !dialog.contains(document.activeElement)) {
        event.preventDefault();
        (first ?? dialog).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    const focusFrame = requestAnimationFrame(() => {
      const initialTarget = dialog?.querySelector<HTMLElement>(focusableSelector) ?? dialog;
      initialTarget?.focus();
    });

    return () => {
      unregisterNotifications();
      document.body.style.overflow = previousOverflow;
      cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', handleKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, [isOpen, mounted, titleId]);

  if (!isOpen || !mounted) return null;

  const sizeClasses = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    wide: 'max-w-[72rem]',
  };

  return createPortal(
    <div className="nv-modal-overlay fixed inset-0 z-[80] flex items-center justify-center p-4 sm:p-6">
      {/* Backdrop */}
      <div 
        className="fixed inset-0 bg-black/55"
        aria-hidden="true"
        data-interactive="true"
        onClick={onClose}
      />

      {/* Modal Container */}
      <div 
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={`nv-modal-dialog relative flex max-h-[calc(100dvh-2rem)] w-full flex-col ${sizeClasses[size]} overflow-hidden rounded-lg border border-border bg-surface-elevated p-4 text-left shadow-elevated sm:max-h-[calc(100dvh-3rem)] sm:p-6`}
      >
        {/* Header */}
        <div className="nv-modal-header mb-3 flex shrink-0 items-start justify-between border-b border-border/10 pb-3 sm:mb-4 sm:pb-4">
          <div>
            <h3 id={titleId} className="text-lg font-semibold leading-6 text-foreground">
              {title}
            </h3>
            {description && (
              <p id={descriptionId} className="mt-1 text-sm text-muted-foreground">
                {description}
              </p>
            )}
          </div>
          <IconButton label="Fechar janela" variant="ghost" size="sm" className="h-8 w-8 rounded-md hover:bg-muted" onClick={onClose}>
            <X className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          </IconButton>
        </div>

        {/* Content */}
        <div className={`nv-modal-content min-h-0 overflow-y-auto pr-1 modal-scrollbar ${size !== 'wide' ? 'max-h-[70vh]' : ''}`}>
          {children}
        </div>
        {footer && <div className="mt-3 flex shrink-0 flex-wrap justify-end gap-2 border-t border-border pt-3">{footer}</div>}
        <Notifications id={titleId} />
      </div>
    </div>,
    document.body,
  );
}

export default Modal;
