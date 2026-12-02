import { isValidCnpj, normalizeCnpj, type CnpjCompany } from './cnpj';

const unavailable = 'Consulta de CNPJ indisponível no momento. Tente novamente ou preencha os dados manualmente.';
const invalidResponse = 'A consulta não retornou dados válidos para este CNPJ. Preencha os dados manualmente.';
export class CnpjLookupError extends Error {}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
}

export function parseCnpjCompany(value: unknown, expectedCnpj: string): CnpjCompany {
  const company = record(value);
  const branch = record(company.estabelecimento);
  const cnpj = normalizeCnpj(text(branch.cnpj, 18));
  const companyName = text(company.razao_social);
  if (cnpj !== normalizeCnpj(expectedCnpj) || !companyName) throw new CnpjLookupError(invalidResponse);
  const email = text(branch.email, 254).toLowerCase();
  const phone = (text(branch.ddd1, 3) + text(branch.telefone1, 12)).replace(/\D/g, '');
  const street = [text(branch.tipo_logradouro), text(branch.logradouro)].filter(Boolean).join(' ');
  const location = [text(record(branch.cidade).nome), text(record(branch.estado).sigla, 2)].filter(Boolean).join(' - ');
  const cep = text(branch.cep, 8);
  const address = [street, text(branch.numero, 30), text(branch.complemento), text(branch.bairro), location,
    /^\d{8}$/.test(cep) ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : '',
  ].filter(Boolean).join(', ');
  return {
    cnpj, companyName, tradeName: text(branch.nome_fantasia),
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '',
    phone: /^\d{10,11}$/.test(phone) ? phone : '',
    address, registrationStatus: text(branch.situacao_cadastral, 40),
  };
}

export async function fetchCnpjCompany(input: string): Promise<CnpjCompany> {
  if (!isValidCnpj(input)) throw new CnpjLookupError('Informe um CNPJ válido para consultar. CPF não possui consulta automática.');
  const cnpj = normalizeCnpj(input);
  try {
    const response = await fetch(`https://api.opencnpj.com.br/cnpj/${cnpj}`, {
      headers: { Accept: 'application/json' }, cache: 'no-store', redirect: 'error',
      credentials: 'omit', signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 404) throw new CnpjLookupError('CNPJ não encontrado na base pública. Confira o documento ou preencha os dados manualmente.');
    if (response.status === 429) throw new CnpjLookupError('O serviço de consulta atingiu o limite. Aguarde um pouco ou preencha os dados manualmente.');
    if (!response.ok) throw new CnpjLookupError(unavailable);
    const reader = response.body?.getReader();
    if (!reader) throw new CnpjLookupError(invalidResponse);
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        size += result.value.byteLength;
        if (size > 512_000) { await reader.cancel(); throw new CnpjLookupError(invalidResponse); }
        chunks.push(result.value);
      }
    } finally { reader.releaseLock(); }
    let payload: unknown;
    try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new CnpjLookupError(invalidResponse); }
    return parseCnpjCompany(payload, cnpj);
  } catch (error) {
    // Never propagate provider URLs, response bodies or driver diagnostics.
    const messages = [unavailable, invalidResponse,
      'CNPJ não encontrado na base pública. Confira o documento ou preencha os dados manualmente.',
      'O serviço de consulta atingiu o limite. Aguarde um pouco ou preencha os dados manualmente.'];
    if (error instanceof CnpjLookupError && messages.includes(error.message)) throw error;
    throw new CnpjLookupError(unavailable);
  }
}
