import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export function encryptionReady() {
  return /^[a-f0-9]{64}$/i.test(process.env.NVHUB_INTEGRATIONS_KEY || '');
}
function encryptionKey() {
  if (!encryptionReady()) throw new Error('Configure a chave de proteção das integrações no servidor.');
  return Buffer.from(process.env.NVHUB_INTEGRATIONS_KEY!, 'hex');
}
// AAD binds the ciphertext to its tenant, client, provider and account.
export function sealCredentials(value: unknown, context: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join('.');
}
export function openCredentials<T>(value: string, context: string): T {
  const [version, iv, tag, data] = value.split('.');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Credenciais inválidas. Reconecte a conta.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(iv, 'base64'));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8')) as T;
  } catch { throw new Error('Não foi possível abrir as credenciais. Reconecte a conta.'); }
}
export const captureKey = () => randomBytes(32).toString('base64url');
export const hashCaptureKey = (key: string) => createHash('sha256').update(key).digest('hex');
