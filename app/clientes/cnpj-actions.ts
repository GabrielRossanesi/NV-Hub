'use server';

import { getSession, getActiveOrganizationId } from '../../lib/tenant';
import { requireTenantFeature } from '../../lib/authorization';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { checkRateLimit } from '../../lib/rate-limit';
import { fetchCnpjCompany, CnpjLookupError } from '../../lib/cnpj-lookup';
import { isValidCnpj, type CnpjLookupResult } from '../../lib/cnpj';

export async function lookupClientCnpj(document: string): Promise<CnpjLookupResult> {
  if (!isDatabaseDataMode) return { success: false, error: 'A consulta pública está disponível no ambiente autenticado.' };
  try {
    const session = await getSession();
    if (!session) throw new Error('Entre na sua conta para consultar um CNPJ.');
    const organizationId = await getActiveOrganizationId(session);
    await requireTenantFeature(organizationId, 'clients', true);
    if (typeof document !== 'string' || document.length > 30 || !isValidCnpj(document)) return { success: false, error: 'Informe um CNPJ válido para consultar. CPF não possui consulta automática.' };
    const rate = await checkRateLimit(`cnpj-lookup:${organizationId}:${session.user.id}`, 20, 60_000);
    if (!rate.allowed) return { success: false, error: 'Você fez muitas consultas. Aguarde um minuto ou preencha os dados manualmente.' };
    try { return { success: true, data: await fetchCnpjCompany(document) }; }
    catch (error) { return { success: false, error: error instanceof CnpjLookupError ? error.message : 'Consulta indisponível. Preencha os dados manualmente.' }; }
  } catch {
    return { success: false, error: 'Não foi possível consultar o CNPJ. Confira seu acesso ou preencha os dados manualmente.' };
  }
}
