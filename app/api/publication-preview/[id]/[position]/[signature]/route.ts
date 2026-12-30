import prisma from '../../../../../../lib/prisma';
import { assertPublicApprovalAvailable } from '../../../../../../lib/publication-approval';
import { missingPublicationImage, publicationImageResponse, validApprovalCreativeSignature } from '../../../../../../lib/publication-media-store';

export async function GET(request: Request, { params }: { params: Promise<{ id: string; position: string; signature: string }> }) {
  try {
    const { id, position: index, signature } = await params;
    if (!/^\d{1,2}$/.test(index) || Number(index) > 11 || !/^[a-f0-9]{64}$/.test(signature)) return missingPublicationImage();
    const position = Number(index);
    const row = await prisma.publication.findUnique({ where: { id }, select: {
      id: true, clientId: true, client: { select: { status: true, archivedAt: true } }, approvalToken: true, createdAt: true, status: true, archivedAt: true,
      organization: { select: { isActive: true, archivedAt: true, planId: true, features: { select: { publications: true } } } },
    } });
    if (!row || !validApprovalCreativeSignature(row, position, signature)) return missingPublicationImage();
    assertPublicApprovalAvailable(row);
    const media = await prisma.publicationMedia.findFirst({
      where: { publicationId: id, position, publication: { approvalToken: row.approvalToken, archivedAt: null } },
      select: { asset: { select: { content: true } } },
    });
    return media ? publicationImageResponse(request, media.asset.content, 'image/webp', true) : missingPublicationImage();
  } catch {
    return missingPublicationImage();
  }
}
