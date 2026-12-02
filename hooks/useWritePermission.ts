'use client';
import { useDatabaseTenantContext } from './useDatabaseTenantContext';
import { isDatabaseDataMode } from '../lib/data-mode';
import { writableRoles, type OperationalFeature } from '../lib/organization-policy';

export function useWritePermission(feature: OperationalFeature) {
  const { context } = useDatabaseTenantContext();
  return !isDatabaseDataMode || !!(context?.features[feature] && writableRoles.has(context.membershipRole));
}
