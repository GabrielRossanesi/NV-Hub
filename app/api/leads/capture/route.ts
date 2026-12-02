import { hashCaptureKey } from '../../../../lib/ads-crypto';
import { normalizeLead } from '../../../../lib/ads-validation';
import { checkRateLimit, getClientIp } from '../../../../lib/rate-limit';
import { getPlanDefaultFeatures } from '../../../../lib/organization-policy';
import { serializable } from '../../../../lib/transaction';
import { isDatabaseDataMode } from '../../../../lib/data-mode';
import { logServerError } from '../../../../lib/action-errors';

export const runtime = 'nodejs';
const reply = (status: number, message: string, headers: Record<string, string> = {}) => Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
class PayloadError extends Error {}
async function body(request: Request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new PayloadError('Envie JSON.');
  const reader = request.body?.getReader();
  if (!reader) throw new PayloadError('Payload vazio.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      size += result.value.byteLength;
      if (size > 16384) { await reader.cancel(); throw new PayloadError('Payload excede 16 KB.'); }
      chunks.push(result.value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown; }
  catch { throw new PayloadError('JSON inválido.'); }
}

// Server-to-server only. No CORS or browser-embedded API keys.
export async function POST(request: Request) {
  if (!isDatabaseDataMode) return reply(503, 'Captura indisponível neste ambiente.');
  try {
    const ip = await getClientIp();
    const ingress = await checkRateLimit(`lead-ingress:${ip}`, 120, 60_000);
    if (!ingress.allowed) return reply(429, 'Aguarde para reenviar.', { 'Retry-After': String(ingress.retryAfterSec) });
    const auth = request.headers.get('authorization') || '';
    if (!/^Bearer [A-Za-z0-9_-]{43}$/.test(auth)) return reply(401, 'Chave inválida ou captura desativada.');
    const keyHash = hashCaptureKey(auth.slice(7));
    const rate = await checkRateLimit(`lead-capture:${keyHash}`, 60, 60_000);
    if (!rate.allowed) return reply(429, 'Aguarde para reenviar.', { 'Retry-After': String(rate.retryAfterSec) });
    const payload = await body(request);
    let lead: ReturnType<typeof normalizeLead>;
    try { lead = normalizeLead(payload); } catch (error) { throw new PayloadError(error instanceof Error ? error.message : 'Payload inválido.'); }
    const accepted = await serializable(async tx => {
      const intake = await tx.leadIntake.findUnique({ where: { keyHash }, include: { client: { include: { organization: { include: { features: true } } } } } });
      if (!intake) return false;
      const { client } = intake, org = client.organization;
      if (client.archivedAt || client.status === 'archived' || !org.isActive || org.archivedAt || !(org.features?.clients ?? getPlanDefaultFeatures(org.planId as 'starter' | 'pro' | 'enterprise').clients)) return false;
      // The key fixes BOTH tenant and client. Payload cannot select a destination.
      await tx.capturedLead.upsert({
        where: { organizationId_clientId_externalId: { organizationId: intake.organizationId, clientId: intake.clientId, externalId: lead.externalId } },
        create: { organizationId: intake.organizationId, clientId: intake.clientId, ...lead }, update: {},
      });
      return true;
    });
    return accepted ? reply(202, 'Lead recebido.') : reply(401, 'Chave inválida ou captura desativada.');
  } catch (error) {
    if (error instanceof PayloadError) return reply(400, error.message);
    logServerError('leads.capture', error);
    return reply(503, 'Captura temporariamente indisponível. Reenvie com o mesmo externalId.');
  }
}
