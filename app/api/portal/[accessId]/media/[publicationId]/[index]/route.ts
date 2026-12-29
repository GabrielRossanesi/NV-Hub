import { loadPortalAccess } from '../../../../../../../lib/portal-access';
import { portalPublications, publicationMedia } from '../../../../../../../lib/portal-data';
import prisma from '../../../../../../../lib/prisma';
import { publicationImageResponse } from '../../../../../../../lib/publication-media-store';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

export async function GET(request: Request, { params }: { params: Promise<{ accessId: string; publicationId: string; index: string }> }) {
  const { accessId, publicationId, index } = await params;
  const result = await loadPortalAccess(accessId, 'social');
  if (result.kind !== 'allowed' || !/^\d{1,2}$/.test(index)) return new Response(null, { status: 404, headers });
  const requested = new URL(request.url).searchParams.get('revision');
  if (requested !== null && !/^[1-9]\d{0,8}$/.test(requested)) return new Response(null, { status: 404, headers });
  const row = await prisma.publication.findFirst({ where: { ...portalPublications(result.access), id: publicationId, ...(requested ? { revision: Number(requested) } : {}) }, select: { imageUrl: true, images: true,
    creatives: { where: { position: Number(index) }, select: { position: true, asset: { select: { content: true } } } } } });
  if (row?.creatives[0]) return publicationImageResponse(request, row.creatives[0].asset.content, 'image/webp', true);
  const url = row && publicationMedia(row).find(item => item.index === Number(index))?.url;
  const media = url && /^data:(image\/(?:jpeg|png|webp));base64,([a-z0-9+/=]+)$/i.exec(url);
  if (!media) return new Response(null, { status: 404, headers });
  return new Response(new Uint8Array(Buffer.from(media[2], 'base64')), { headers: { ...headers, 'Content-Type': media[1] } });
}
