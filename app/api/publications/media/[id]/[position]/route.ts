import { requireTenantFeature } from '../../../../../../lib/authorization';
import { getActiveOrganizationId } from '../../../../../../lib/tenant';
import prisma from '../../../../../../lib/prisma';
import { imageDataPattern, publicationSources } from '../../../../../../lib/publication-media';
import { missingPublicationImage, publicationImageResponse } from '../../../../../../lib/publication-media-store';

export async function GET(request: Request, { params }: { params: Promise<{ id: string; position: string }> }) {
  try {
    const { id, position: index } = await params;
    if (!/^\d{1,2}$/.test(index) || Number(index) > 11) return missingPublicationImage();
    const position = Number(index);
    const organizationId = await getActiveOrganizationId();
    await requireTenantFeature(organizationId, 'publications');
    const media = await prisma.publicationMedia.findFirst({ where: { publicationId: id, organizationId, position },
      select: { asset: { select: { content: true } } } });
    if (media) return publicationImageResponse(request, media.asset.content);
    const row = await prisma.publication.findFirst({ where: { id, organizationId }, select: { imageUrl: true, images: true } });
    const legacy = row && imageDataPattern.exec(publicationSources(row)[position] || '');
    return legacy ? publicationImageResponse(request, Buffer.from(legacy[2], 'base64'), legacy[1]) : missingPublicationImage();
  } catch {
    return missingPublicationImage();
  }
}
