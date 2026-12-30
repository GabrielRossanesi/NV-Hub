'use client';

import { useState } from 'react';
import { useDatabaseTenantContext } from './useDatabaseTenantContext';

// Never silently retarget a mounted editor when a shared layout refreshes.
export function useFormOrganization() {
  const { context } = useDatabaseTenantContext();
  const id = context?.organization.id ?? '';
  const [initial, setInitial] = useState(id);
  if (!initial && id) setInitial(id);
  return initial;
}
