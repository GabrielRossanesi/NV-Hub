'use client';

import { useRef } from 'react';

// A lost response leaves the same key on the open form. Rotate only on
// confirmation or explicit start of a new operation.
export function useWriteIntent() {
  const pending = useRef(new Map<string, string>());
  return {
    key(scope = '') {
      const key = pending.current.get(scope) ?? crypto.randomUUID();
      pending.current.set(scope, key);
      return key;
    },
    reset(scope = '') { pending.current.delete(scope); },
  };
}
