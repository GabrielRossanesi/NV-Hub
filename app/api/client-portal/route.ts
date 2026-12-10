import { portalHash, publicationPortalImage, portalMonthPattern, sharedPublicationStatuses } from '../../../lib/client-portal';
import { isDatabaseDataMode } from '../../../lib/data-mode';
import { getPlanDefaultFeatures } from '../../../lib/organization-policy';
import prisma from '../../../lib/prisma';
import { approvalExpiry, approvalUrl } from '../../../lib/publication-approval';
import { checkRateLimit, getClientIp } from '../../../lib/rate-limit';
import { operationalToday, taskDay } from '../../../lib/task-template-plan';
import { logServerError } from '../../../lib/action-errors';
import type { PlanType } from '../../../types';
import { publicationImageResponse } from '../../../lib/publication-media-store';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
const expired = () => Response.json({ error: 'Link inválido ou expirado. Solicite um novo acesso à equipe.' }, { status: 404, headers });

export async function POST(request: Request) {
  if (!isDatabaseDataMode) return expired();
  try {
    const payload = await request.json().catch(() => null);
    if (typeof payload?.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(payload.token)) return expired();
    const today = taskDay(operationalToday());
    const month = payload.month ?? today.slice(0, 7);
    if (typeof month !== 'string' || !portalMonthPattern.test(month)) return Response.json({ error: 'Selecione um mês válido.' }, { status: 400, headers });
    const preview = payload.preview;
    if (preview !== undefined && (typeof preview !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(preview))) return expired();
    const hash = portalHash(payload.token);
    const rate = await checkRateLimit(`client-portal:${await getClientIp()}`, 90, 60_000);
    if (!rate.allowed) return Response.json({ error: 'Aguarde um minuto e tente novamente.' }, { status: 429, headers: { ...headers, 'Retry-After': String(rate.retryAfterSec) } });
    const now = new Date();
    const result = await prisma.$transaction(async tx => {
      const client = await tx.client.findFirst({
        where: { portalTokenHash: hash, portalExpiresAt: { gt: now }, archivedAt: null, status: { not: 'archived' }, organization: { isActive: true, archivedAt: null } },
        select: { id: true, companyName: true, organizationId: true, organization: { select: { planId: true, features: { select: { publications: true, clients: true } } } } },
      });
      if (!client) return null;
      const feature = client.organization.features ?? getPlanDefaultFeatures(client.organization.planId as PlanType);
      if (!feature.clients || !feature.publications) return null;
      const where = { organizationId: client.organizationId, clientId: client.id, archivedAt: null, status: { in: sharedPublicationStatuses }, scheduledDate: { startsWith: month + '-' } };
      if (preview) {
        const row = await tx.publication.findFirst({ where: { ...where, id: preview }, select: { imageUrl: true, images: true,
          creatives: { where: { position: 0 }, select: { asset: { select: { content: true } } } } } });
        if (row?.creatives[0]) return publicationImageResponse(request, row.creatives[0].asset.content, 'image/webp', true);
        const image = row && publicationPortalImage(row);
        const match = image && /^data:(image\/(?:jpeg|png|webp));base64,([a-z0-9+/=]+)$/i.exec(image);
        return match ? new Response(new Uint8Array(Buffer.from(match[2], 'base64')), { headers: { ...headers, 'Content-Type': match[1] } }) : null;
      }
      const rows = await tx.publication.findMany({
        where,
        orderBy: [{ scheduledDate: 'asc' }, { id: 'asc' }], take: 101,
        select: { id: true, caption: true, imageUrl: true, images: true, clientComments: true, scheduledDate: true, status: true, approvalToken: true, createdAt: true,
          creatives: { where: { position: 0 }, select: { position: true } } },
      });
      return { name: client.companyName, month, truncated: rows.length > 100, publications: rows.slice(0, 100).map(row => {
        const image = publicationPortalImage(row);
        const embeddedImage = !!row.creatives[0] || (image?.startsWith('data:') ?? false);
        return { id: row.id, caption: row.caption, image: embeddedImage ? null : image, embeddedImage,
          date: row.scheduledDate, status: row.status, comment: row.status === 'changes_requested' ? row.clientComments : null,
          approval: row.status === 'pending_approval' && Date.parse(approvalExpiry(row)) > now.getTime() ? approvalUrl(row.approvalToken) : null };
      }) };
    }, { isolationLevel: 'RepeatableRead' });
    return result instanceof Response ? result : result ? Response.json(result, { headers }) : expired();
  } catch (error) {
    logServerError('client.portal.read', error);
    return Response.json({ error: 'Não foi possível carregar o portal. Tente novamente.' }, { status: 503, headers });
  }
}
