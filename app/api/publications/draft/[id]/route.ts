import { requireTenantFeature } from '../../../../../lib/authorization';
import { getActiveOrganizationId } from '../../../../../lib/tenant';
import prisma from '../../../../../lib/prisma';
import { missingPublicationImage, publicationImageResponse } from '../../../../../lib/publication-media-store';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!/^[a-f0-9-]{36}$/i.test(id)) return missingPublicationImage();
    const organizationId = await getActiveOrganizationId();
    const { userId } = await requireTenantFeature(organizationId, 'publications', true);
    const draft = await prisma.publicationMediaDraft.findFirst({
      where: { id, organizationId, userId, expiresAt: { gt: new Date() } },
      select: { asset: { select: { content: true } } },
    });
    return draft ? publicationImageResponse(request, draft.asset.content, 'image/webp', true) : missingPublicationImage();
  } catch {
    return missingPublicationImage();
  }
}
