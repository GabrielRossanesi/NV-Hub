'use client';
import { useEffect } from 'react';
import { notify } from '../lib/notifications';

// Existing inline errors remain next to the fields needed to recover the draft.
export function useOperationNotifications({ busy = false, error = '', success = '' }: { busy?: boolean; error?: string; success?: string }) {
  useEffect(() => { if (busy) return notify.saving(); }, [busy]);
  useEffect(() => { if (error) notify.error(error); }, [error]);
  useEffect(() => { if (success) notify.success(success); }, [success]);
}
