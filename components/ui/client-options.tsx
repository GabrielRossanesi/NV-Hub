'use client';

import { useState } from 'react';
import { clientChoices } from '../../app/clientes/actions';
import { useDatabaseTenantContext } from '../../hooks/useDatabaseTenantContext';
import { useFormOrganization } from '../../hooks/useFormOrganization';
import { useServerPage } from './server-page';

export function useClientOptions(open: boolean, selected: string) {
  const org = useFormOrganization();
  const { context } = useDatabaseTenantContext();
  const [search, setSearch] = useState('');
  const page = useServerPage(undefined, { org, search, selected }, clientChoices,
    open && !!org && !!context?.features.clients && org === context.organization.id);
  const tools = <>
    {(search || (page.data?.pages ?? 0) > 1) && <input type="search" className="nv-input w-full" aria-label="Buscar cliente" placeholder="Buscar cliente" value={search} onChange={e => setSearch(e.target.value)} />}
    {page.controls}
  </>;
  return { rows: page.data?.rows ?? [], tools };
}
