/** Numeric and alphanumeric CNPJ use modulo 11, with ASCII minus 48 values. */
export function normalizeCnpj(value: string): string {
  return value.trim().toUpperCase().replace(/[.\s/\-]/g, '');
}

export function isValidCnpj(value: string): boolean {
  const cnpj = normalizeCnpj(value);
  if (!/^[A-Z0-9]{12}\d{2}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
  function digit(base: string) {
    let sum = 0;
    let weight = 2;
    for (let index = base.length - 1; index >= 0; index--) {
      sum += (base.charCodeAt(index) - 48) * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const remainder = sum % 11;
    return remainder < 2 ? '0' : String(11 - remainder);
  }
  const first = digit(cnpj.slice(0, 12));
  return cnpj.slice(12) === first + digit(cnpj.slice(0, 12) + first);
}

export type CnpjCompany = {
  cnpj: string;
  companyName: string;
  tradeName: string;
  email: string;
  phone: string;
  address: string;
  registrationStatus: string;
};

export type CnpjLookupResult = { success: true; data: CnpjCompany } | { success: false; error: string };
