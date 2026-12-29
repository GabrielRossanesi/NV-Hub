'use server';

import { createHmac, randomInt } from 'node:crypto';
import { requireTenantFeature } from '../../lib/authorization';
import { checkWriteSession, changedCompany, expectedCompany } from '../../lib/write-context';
import { getSession } from '../../lib/tenant';
import { checkRateLimit } from '../../lib/rate-limit';
import prisma from '../../lib/prisma';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { logServerError } from '../../lib/action-errors';
import { downloadPublicationImage } from '../../lib/publication-image-download';
import { encodePublicationImage, verifyOptimizedPublicationImage } from '../../lib/publication-image-server';
import { storePublicationAsset } from '../../lib/publication-media-store';
import { publicationImageLimits, type PreparedPublicationCreative } from '../../lib/publication-media';

let activeJobs = 0;

async function reserveTenantSlot(organizationId: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error('Limite de processamento indisponível.');
  const lease = randomInt(1, 2_147_483_647);
  for (let slot = 0; slot < 2; slot += 1) {
    const key = createHmac('sha256', secret).update(`publication-media-slot:${organizationId}:${slot}`).digest('hex');
    const held = await prisma.$queryRaw<{ key: string }[]>`
      INSERT INTO public.approval_rate_limit (key, count, "resetAt")
      VALUES (${key}, ${lease}, CURRENT_TIMESTAMP + interval '45 seconds')
      ON CONFLICT (key) DO UPDATE SET count = EXCLUDED.count, "resetAt" = EXCLUDED."resetAt"
        WHERE approval_rate_limit."resetAt" <= CURRENT_TIMESTAMP
      RETURNING key
    `;
    if (held.length) return { key, lease };
  }
  return null;
}

export async function preparePublicationCreative(form: FormData, expectedOrg: string): Promise<{ media?: PreparedPublicationCreative; error?: string }> {
  if (!isDatabaseDataMode) return { error: 'A captura externa está disponível no ambiente conectado.' };
  let acquired = false;
  let tenantSlot: Awaited<ReturnType<typeof reserveTenantSlot>> = null;
  try {
    const session = await getSession();
    if (!session) return { error: 'Entre novamente.' };
    const organizationId = expectedCompany(session, expectedOrg);
    const membership = await requireTenantFeature(organizationId, 'publications', true);
    const userId = membership.userId;
    if (activeJobs >= 2) return { error: 'Há mídias em processamento. Aguarde e tente novamente.' };
    activeJobs += 1;
    acquired = true;
    const file = form.get('file');
    const url = form.get('url');
    if ((typeof url === 'string') === (file instanceof File)) return { error: 'Informe um arquivo ou uma URL.' };
    const limit = await checkRateLimit(`publication-media:${organizationId}:${userId}`, 24, 60_000);
    if (!limit.allowed) return { error: `Aguarde ${limit.retryAfterSec}s para preparar mais mídias.` };
    const tenantLimit = await checkRateLimit(`publication-media-tenant:${organizationId}`, 80, 60_000);
    if (!tenantLimit.allowed) return { error: `Aguarde ${tenantLimit.retryAfterSec}s para preparar mais mídias.` };
    tenantSlot = await reserveTenantSlot(organizationId);
    if (!tenantSlot) return { error: 'A empresa já está processando duas mídias. Aguarde e tente novamente.' };

    let originalUrl: string | undefined;
    let originalBytes: number | undefined;
    let name: string | undefined;
    let image: { content: Uint8Array; width: number; height: number };
    if (typeof url === 'string') {
      try {
        const remote = await downloadPublicationImage(url);
        originalUrl = remote.originalUrl;
        originalBytes = remote.content.length;
        image = await encodePublicationImage(remote.content);
      } catch (error) {
        const message = error instanceof Error && /^([AO] |Informe |Escolha |Não foi possível cheg)/.test(error.message)
          ? error.message : 'Não foi possível acessar a imagem externa. Use outro link ou envie o arquivo.';
        return { error: message };
      }
    } else if (file instanceof File) {
      if (!file.size || file.size > publicationImageLimits.optimized) return { error: 'A imagem otimizada deve ter até 500 KB.' };
      const declaredSize = Number(form.get('originalBytes'));
      if (Number.isInteger(declaredSize) && declaredSize > 0 && declaredSize <= publicationImageLimits.original) originalBytes = declaredSize;
      name = file.name.slice(0, 180);
      try { image = await verifyOptimizedPublicationImage(new Uint8Array(await file.arrayBuffer())); }
      catch (error) { return { error: error instanceof Error ? error.message : 'Arquivo inválido.' }; }
    } else {
      return { error: 'Informe um arquivo ou uma URL.' };
    }
    const source = originalUrl ? 'external_url' : 'upload';
    const id = await prisma.$transaction(async tx => {
      await checkWriteSession(tx, session, expectedOrg, membership);
      const assetHash = await storePublicationAsset(tx, organizationId, image);
      const draft = await tx.publicationMediaDraft.create({
        data: { organizationId, userId, assetHash, originalUrl, originalBytes, name, source, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) },
        select: { id: true },
      });
      return draft.id;
    });
    return { media: { draftId: id, url: `/api/publications/draft/${id}`, source, originalUrl, originalBytes, name,
      bytes: image.content.length, width: image.width, height: image.height } };
  } catch (error) {
    if (error instanceof Error && error.message === changedCompany) return { error: changedCompany };
    logServerError('publication.media.prepare', error);
    return { error: 'Não foi possível preparar a mídia. Confira seu acesso e tente novamente.' };
  } finally {
    if (acquired) activeJobs -= 1;
    if (tenantSlot) {
      await prisma.$executeRaw`DELETE FROM public.approval_rate_limit WHERE key = ${tenantSlot.key} AND count = ${tenantSlot.lease}`
        .catch(error => logServerError('publication.media.slot-release', error));
    }
  }
}
