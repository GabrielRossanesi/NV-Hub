'use server';

import { requireTenantFeature, resolveResponsible, requireClientRelation } from '../../lib/authorization';
import { approvalUrl, validApprovalToken, approvalExpiry, assertPublicApprovalAvailable } from '../../lib/publication-approval';
import { permissionDecision } from '../../lib/access-policy';
import { serializable } from '../../lib/transaction';
import { civilDate } from '../../lib/civil-date';
import { logServerError, actionError } from '../../lib/action-errors';
import prisma from '../../lib/prisma';
import { getActiveOrganizationId, getSession } from '../../lib/tenant';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { checkRateLimit, getClientIp } from '../../lib/rate-limit';
import crypto from 'crypto';
import type { Publication, PublicApprovalPublication } from '../../types';
import { Publication as PrismaPublication } from '@prisma/client';
import { measureServerTiming } from '../../lib/performance';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';

// Colunas seguras para servir na rota pública de aprovação (sem login).
// Mantém a lista explícita para nunca vazar organizationId, clientId,
// clientName, responsibleUser, metadados de arquivo, archivedBy, etc.
const PUBLIC_APPROVAL_SELECT = {
  id: true,
  companyName: true,
  caption: true,
  scheduledDate: true,
  status: true,
  approvalToken: true,
  clientComments: true,
  platform: true,
  postType: true,
  images: true,
  imageUrl: true,
  channels: true,
  archivedAt: true,
  createdAt: true,
  organization: { select: { isActive: true, archivedAt: true, planId: true, features: { select: { publications: true } } } },
} as const;

type PublicApprovalRow = Pick<
  PrismaPublication,
  'id' | 'companyName' | 'caption' | 'scheduledDate' | 'status' | 'approvalToken'
  | 'clientComments' | 'platform' | 'postType' | 'images' | 'imageUrl' | 'channels'
  | 'archivedAt' | 'createdAt'
>;

function parseJsonStringArray(value: PrismaPublication['images']): string[] {
  if (!value) return [];
  try {
    if (typeof value === 'string') return JSON.parse(value) as string[];
    if (Array.isArray(value)) return value as string[];
  } catch (e) {
    logServerError('Error parsing JSON array:', e);
  }
  return [];
}

const computeApprovalExpiry = approvalExpiry;

// Mapeia uma linha (com colunas restritas) para o DTO público. Só recebe o que
// já foi selecionado com PUBLIC_APPROVAL_SELECT, então não há risco de vazar
// campos internos por engano.
function mapRowToPublicApproval(dbPub: PublicApprovalRow): PublicApprovalPublication {
  let imagesArr = parseJsonStringArray(dbPub.images);
  if (imagesArr.length === 0 && dbPub.imageUrl) {
    imagesArr = [dbPub.imageUrl];
  }

  let channelsArr = parseJsonStringArray(dbPub.channels);
  if (channelsArr.length === 0 && dbPub.platform) {
    channelsArr = [dbPub.platform];
  }

  return {
    id: dbPub.id,
    companyName: dbPub.companyName || '',
    caption: dbPub.caption || '',
    scheduledDate: dbPub.scheduledDate || '',
    status: (dbPub.status || 'pending_approval') as PublicApprovalPublication['status'],
    approvalToken: dbPub.approvalToken,
    approvalLink: approvalUrl(dbPub.approvalToken),
    approvalLinkStatus: dbPub.status === 'approved'
      ? 'approved'
      : (dbPub.status === 'changes_requested' ? 'changes_requested' : 'active'),
    approvalLinkExpiresAt: computeApprovalExpiry(dbPub),
    clientComments: dbPub.clientComments || undefined,
    platform: (dbPub.platform || 'instagram') as PublicApprovalPublication['platform'],
    postType: (dbPub.postType || 'single_image') as 'single_image' | 'carousel',
    images: imagesArr,
    imageUrl: dbPub.imageUrl || '',
    channels: channelsArr,
    archivedAt: dbPub.archivedAt ? dbPub.archivedAt.toISOString() : undefined,
  };
}

// Prefixa a ação de auditoria quando ela foi executada por um operador de
// plataforma simulando o tenant (bypass), para não se confundir com ação de
// um membro real da organização.
function auditAction(base: string, membership?: { viaOperatorBypass?: boolean }): string {
  return membership?.viaOperatorBypass ? `[SIMULACAO_OPERADOR] ${base}` : base;
}

function generateShortToken(): string {
  return `approval_${Date.now().toString(36)}_${crypto.randomBytes(24).toString('hex')}`;
}

// Helper to map DB Publication to frontend Publication shape
function mapDbPubToPub(dbPub: PrismaPublication, includeApprovalLink = true): Publication {
  let imagesArr: string[] = [];
  if (dbPub.images) {
    try {
      if (typeof dbPub.images === 'string') {
        imagesArr = JSON.parse(dbPub.images);
      } else if (Array.isArray(dbPub.images)) {
        imagesArr = dbPub.images as string[];
      }
    } catch (e) {
      logServerError('Error parsing images JSON:', e);
    }
  }
  if (imagesArr.length === 0 && dbPub.imageUrl) {
    imagesArr = [dbPub.imageUrl];
  }

  let channelsArr: string[] = [];
  if (dbPub.channels) {
    try {
      if (typeof dbPub.channels === 'string') {
        channelsArr = JSON.parse(dbPub.channels);
      } else if (Array.isArray(dbPub.channels)) {
        channelsArr = dbPub.channels as string[];
      }
    } catch (e) {
      logServerError('Error parsing channels JSON:', e);
    }
  }
  // Fallback to platform if channels is empty
  if (channelsArr.length === 0 && dbPub.platform) {
    channelsArr = [dbPub.platform];
  }

  const expiresAt = approvalExpiry(dbPub);
  const approvalToken = includeApprovalLink && Date.parse(expiresAt) > Date.now() && !dbPub.archivedAt
    ? dbPub.approvalToken
    : undefined;

  return {
    id: dbPub.id,
    organizationId: dbPub.organizationId,
    clientId: dbPub.clientId || '',
    clientName: dbPub.clientName || '',
    companyName: dbPub.companyName || '',
    imageUrl: dbPub.imageUrl || '',
    images: imagesArr,
    postType: (dbPub.postType || 'single_image') as 'single_image' | 'carousel',
    caption: dbPub.caption || '',
    scheduledDate: dbPub.scheduledDate || '',
    status: (dbPub.status || 'pending_approval') as 'pending_approval' | 'approved' | 'changes_requested' | 'archived',
    approvalToken,
    approvalLink: approvalToken ? approvalUrl(approvalToken) : '',
    approvalLinkStatus: dbPub.status === 'approved' ? 'approved' : (dbPub.status === 'changes_requested' ? 'changes_requested' : 'active'),
    approvalLinkExpiresAt: expiresAt,
    clientComments: dbPub.clientComments || undefined,
    responsibleUser: dbPub.responsibleUser || '',
    platform: (dbPub.platform || 'instagram') as 'instagram' | 'facebook' | 'linkedin' | 'tiktok' | 'google_business' | 'other',
    imageSource: (dbPub.imageSource || 'external_url') as 'upload' | 'external_url',
    imageFileName: dbPub.imageFileName || undefined,
    imageSize: dbPub.imageSize || undefined,
    imageMimeType: dbPub.imageMimeType || undefined,
    createdAt: dbPub.createdAt.toISOString(),
    archivedAt: dbPub.archivedAt ? dbPub.archivedAt.toISOString() : undefined,
    archivedBy: dbPub.archivedBy || undefined,
    channels: channelsArr,
  };
}

async function listPublications(allowApprovalLinks: boolean): Promise<Publication[]> {
  if (!isDatabaseDataMode) return [];

  try {
    const tenantContext = await getCurrentDatabaseTenantContext();
    if (!tenantContext) throw new Error('Unauthorized tenant context.');
    if (tenantContext.features.publications === false) {
      throw new Error('Publications module is disabled for this organization.');
    }
    const activeOrgId = tenantContext.organization.id;
    const membership = await requireTenantFeature(activeOrgId, 'publications');
    const canShare = allowApprovalLinks && permissionDecision(membership.role, 'publications.write', membership.permissionOverrides).allowed;

    const dbPubs = await measureServerTiming('publications/query', () =>
      prisma.publication.findMany({
        where: {
          organizationId: activeOrgId,
        },
        orderBy: {
          createdAt: 'desc',
        },
      }),
    );

    return dbPubs.map(publication => mapDbPubToPub(publication, canShare));
  } catch (err) {
    logServerError('Error fetching real publications:', err);
    throw new Error('Não foi possível carregar as publicações. Tente novamente.');
  }
}

export async function getRealPublications(): Promise<Publication[]> {
  return listPublications(true);
}

export async function getPublicationSummaries(): Promise<Publication[]> {
  return listPublications(false);
}

// The planner distinguishes an unavailable source from a genuinely empty agenda.
export async function getPlannerPublications(): Promise<{ publications: Publication[]; error: string | null }> {
  try {
    return { publications: await getPublicationSummaries(), error: null };
  } catch {
    return { publications: [], error: 'Não foi possível carregar as publicações. As tarefas continuam disponíveis.' };
  }
}

export async function createRealPublication(data: {
  clientId: string;
  clientName: string;
  companyName: string;
  imageUrl: string;
  images: string[];
  postType: string;
  caption: string;
  scheduledDate: string;
  responsibleUser: string;
  platform: string;
  channels: string[];
  imageSource?: string;
  imageFileName?: string;
  imageSize?: number;
  imageMimeType?: string;
}): Promise<{ success: boolean; data?: Publication; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const activeOrgId = await getActiveOrganizationId();
    const membership = await requireTenantFeature(activeOrgId, 'publications', true);
    const canonicalClient = await requireClientRelation(activeOrgId, data.clientId);
    const responsible = await resolveResponsible(activeOrgId, data.responsibleUser);
    if (typeof data.caption !== 'string' || !data.caption.trim() || data.caption.length > 10000) throw new Error('Legenda obrigatória, com até 10000 caracteres.');
    civilDate(data.scheduledDate);
    if (!['single_image', 'carousel'].includes(data.postType)) throw new Error('Tipo de publicação inválido.');
    if (!Array.isArray(data.channels) || data.channels.length > 6 || data.channels.some(channel => !['instagram', 'facebook', 'linkedin', 'tiktok', 'google_business', 'other'].includes(channel))) throw new Error('Canais inválidos.');
    const media = [...new Set([data.imageUrl, ...(data.images || [])])].filter(Boolean);
    if (media.length === 0 || media.length > 11 || media.some(value => typeof value !== 'string' || value.length > 683000 || (!/^https?:\/\//i.test(value) && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)))) throw new Error('Imagem inválida ou muito grande. Use PNG, JPG ou WEBP até 500 KB, ou uma URL HTTPS.');
    if (media.reduce((total, value) => total + value.length, 0) > 900000) throw new Error('As imagens excedem o limite total de envio. Use URLs externas.');


    const token = generateShortToken();

    const firstPlatform = data.platform || (data.channels && data.channels.length > 0 ? data.channels[0] : 'instagram');
    const finalChannels = data.channels && data.channels.length > 0 ? data.channels : [firstPlatform];

    const dbPub = await prisma.$transaction(async (tx) => {
      const record = await tx.publication.create({
        data: {
          organizationId: activeOrgId,
          clientId: data.clientId,
          clientName: canonicalClient.contactName || '',
          companyName: canonicalClient.companyName,
          imageUrl: data.imageUrl,
          images: data.images, // JSON array
          postType: data.postType,
          caption: data.caption,
          scheduledDate: data.scheduledDate,
          status: 'pending_approval',
          approvalToken: token,
          responsibleUser: responsible?.name || '',
          platform: firstPlatform,
          channels: finalChannels,
          imageSource: data.imageSource || 'external_url',
          imageFileName: data.imageFileName,
          imageSize: data.imageSize,
          imageMimeType: data.imageMimeType,
        },
      });

      await tx.auditLog.create({ data: { organizationId: activeOrgId, action: auditAction('PUBLICATION_CREATED', membership), userId: membership.userId, target: record.id } });
      return record;
    });

    return { success: true, data: mapDbPubToPub(dbPub) };
  } catch (err: unknown) {
    logServerError('Error creating real publication:', err);
    const errMsg = actionError(err, 'Erro ao criar publicação.');
    return { success: false, error: errMsg };
  }
}

export async function getPublicationByApprovalToken(token: string): Promise<PublicApprovalPublication | null> {
  if (!isDatabaseDataMode || !validApprovalToken(token)) return null;
  try {
    const ip = await getClientIp();
    if (!(await checkRateLimit(`pub_read:${ip}`, 60, 60_000)).allowed) return null;
    const row = await prisma.publication.findUnique({ where: { approvalToken: token }, select: PUBLIC_APPROVAL_SELECT });
    if (!row) return null;
    assertPublicApprovalAvailable(row);
    return mapRowToPublicApproval(row);
  } catch (error) {
    logServerError('publicApproval.read', error);
    if (error && typeof error === 'object' && 'code' in error) throw new Error('Não foi possível carregar a publicação. Tente novamente em instantes.');
    return null;
  }
}

async function decideByToken(token: string, status: 'approved' | 'changes_requested', feedback?: string): Promise<{ success: boolean; error?: string }> {
  if (!isDatabaseDataMode || !validApprovalToken(token)) return { success: false, error: 'Link inválido.' };
  if (status === 'changes_requested' && (typeof feedback !== 'string' || !feedback.trim() || feedback.trim().length > 2000)) return { success: false, error: 'Informe uma solicitação entre 1 e 2000 caracteres.' };
  const comments = status === 'changes_requested' ? feedback!.trim() : null;
  try {
    const ip = await getClientIp();
    const limit = await checkRateLimit(`pub_mutate:${ip}`, 10, 60_000);
    if (!limit.allowed) return { success: false, error: `Muitas tentativas. Aguarde ${limit.retryAfterSec}s.` };
    await serializable(async (tx) => {
        const row = await tx.publication.findUnique({ where: { approvalToken: token }, include: { organization: { include: { features: true } } } });
        if (!row) throw new Error('Link revogado ou publicação não encontrada.');
        assertPublicApprovalAvailable(row);
        // Reenvio idêntico é idempotente: não atualiza nem duplica o log.
        if (row.status === status && (status === 'approved' || row.clientComments === comments)) return;
        if (row.status !== 'pending_approval') throw new Error('Uma decisão já foi registrada. Solicite um novo link.');
        const result = await tx.publication.updateMany({
          where: { id: row.id, approvalToken: token, status: 'pending_approval', archivedAt: null,
            organization: { isActive: true, archivedAt: null } },
          data: { status, clientComments: comments },
        });
        if (result.count !== 1) throw new Error('A publicação mudou. Recarregue o link.');
        // userId nulo identifica autor externo; depende da migration preparada.
        await tx.auditLog.create({ data: { organizationId: row.organizationId, userId: null,
          action: status === 'approved' ? 'PUBLIC_APPROVAL_APPROVED_EXTERNAL' : 'PUBLIC_APPROVAL_CHANGES_REQUESTED_EXTERNAL', target: row.id } });
    });
    return { success: true };
  } catch (error) {
    logServerError('publicApproval.decide', error);
    return { success: false, error: actionError(error) };
  }
}

export async function approvePublicationByTokenAction(token: string): Promise<{ success: boolean; error?: string }> {
  return decideByToken(token, 'approved');
}
export async function requestPublicationChangesByTokenAction(token: string, feedback: string): Promise<{ success: boolean; error?: string }> {
  return decideByToken(token, 'changes_requested', feedback);
}

export async function archivePublication(publicationId: string): Promise<{ success: boolean; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = await getActiveOrganizationId(session);
    const membership = await requireTenantFeature(activeOrgId, 'publications', true);

    if (typeof publicationId !== 'string' || !publicationId) return { success: false, error: 'Publicação não encontrada.' };

    const dbPub = await prisma.publication.findUnique({
      where: { id: publicationId, organizationId: activeOrgId }
    });

    if (!dbPub) {
      return { success: false, error: 'Publicação não encontrada.' };
    }

    await prisma.$transaction(async (tx) => {
      await tx.publication.update({
        where: { id: publicationId, organizationId: activeOrgId },
        data: {
          status: 'archived',
          archivedAt: new Date(),
          archivedBy: session.user.id
        }
      });

      // Write audit log
      await tx.auditLog.create({
        data: {
          organizationId: activeOrgId,
          action: auditAction(`PUBLICATION_ARCHIVED: ${dbPub.companyName}`, membership),
          userId: session.user.id,
          target: dbPub.id
        }
      });
    });

    return { success: true };
  } catch (err: unknown) {
    logServerError('Error archiving publication:', err);
    const errMsg = actionError(err, 'Erro ao arquivar publicação.');
    return { success: false, error: errMsg };
  }
}

export async function restorePublication(publicationId: string): Promise<{ success: boolean; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = await getActiveOrganizationId(session);
    const membership = await requireTenantFeature(activeOrgId, 'publications', true);

    if (typeof publicationId !== 'string' || !publicationId) return { success: false, error: 'Publicação não encontrada.' };

    const dbPub = await prisma.publication.findUnique({
      where: { id: publicationId, organizationId: activeOrgId }
    });

    if (!dbPub) {
      return { success: false, error: 'Publicação não encontrada.' };
    }

    await prisma.$transaction(async (tx) => {
      await tx.publication.update({
        where: { id: publicationId, organizationId: activeOrgId },
        data: {
          status: 'pending_approval',
          approvalToken: generateShortToken(),
          clientComments: null,
          archivedAt: null,
          archivedBy: null
        }
      });

      // Write audit log
      await tx.auditLog.create({
        data: {
          organizationId: activeOrgId,
          action: auditAction(`PUBLICATION_RESTORED: ${dbPub.companyName}`, membership),
          userId: session.user.id,
          target: dbPub.id
        }
      });
    });

    return { success: true };
  } catch (err: unknown) {
    logServerError('Error restoring publication:', err);
    const errMsg = actionError(err, 'Erro ao restaurar publicação.');
    return { success: false, error: errMsg };
  }
}

export async function updatePublicationAction(
  publicationId: string,
  data: {
    clientId: string;
    clientName: string;
    companyName: string;
    imageUrl: string;
    images: string[];
    postType: string;
    caption: string;
    scheduledDate: string;
    responsibleUser: string;
    platform: string;
    channels: string[];
    imageSource?: string;
    imageFileName?: string;
    imageSize?: number;
    imageMimeType?: string;
  }
): Promise<{ success: boolean; data?: Publication; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = await getActiveOrganizationId(session);
    const membership = await requireTenantFeature(activeOrgId, 'publications', true);
    const canonicalClient = await requireClientRelation(activeOrgId, data.clientId);
    const responsible = await resolveResponsible(activeOrgId, data.responsibleUser);
    if (typeof data.caption !== 'string' || !data.caption.trim() || data.caption.length > 10000) throw new Error('Legenda obrigatória, com até 10000 caracteres.');
    civilDate(data.scheduledDate);
    if (!['single_image', 'carousel'].includes(data.postType)) throw new Error('Tipo de publicação inválido.');
    if (!Array.isArray(data.channels) || data.channels.length > 6 || data.channels.some(channel => !['instagram', 'facebook', 'linkedin', 'tiktok', 'google_business', 'other'].includes(channel))) throw new Error('Canais inválidos.');
    const media = [...new Set([data.imageUrl, ...(data.images || [])])].filter(Boolean);
    if (media.length === 0 || media.length > 11 || media.some(value => typeof value !== 'string' || value.length > 683000 || (!/^https?:\/\//i.test(value) && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)))) throw new Error('Imagem inválida ou muito grande. Use PNG, JPG ou WEBP até 500 KB, ou uma URL HTTPS.');
    if (media.reduce((total, value) => total + value.length, 0) > 900000) throw new Error('As imagens excedem o limite total de envio. Use URLs externas.');


    if (typeof publicationId !== 'string' || !publicationId) return { success: false, error: 'Publicação não encontrada.' };

    const dbPub = await prisma.publication.findUnique({
      where: { id: publicationId, organizationId: activeOrgId }
    });

    if (!dbPub) {
      return { success: false, error: 'Publicação não encontrada.' };
    }

    // Validate that the clientId (if changed) belongs to the organization
    const client = await prisma.client.findFirst({
      where: { id: data.clientId, organizationId: activeOrgId }
    });
    if (!client) {
      return { success: false, error: 'Não autorizado: Cliente não pertence a este inquilino.' };
    }

    const firstPlatform = data.platform || (data.channels && data.channels.length > 0 ? data.channels[0] : 'instagram');
    const finalChannels = data.channels && data.channels.length > 0 ? data.channels : [firstPlatform];

    // Determine status reset behavior
    let statusUpdate = dbPub.status;
    let commentsUpdate = dbPub.clientComments;

    if (dbPub.status === 'approved' || dbPub.status === 'changes_requested') {
      statusUpdate = 'pending_approval';
      commentsUpdate = null;
    }

    const updatedDbPub = await prisma.$transaction(async (tx) => {
      const record = await tx.publication.update({
        where: { id: publicationId, organizationId: activeOrgId },
        data: {
          clientId: data.clientId,
          clientName: canonicalClient.contactName || '',
          companyName: canonicalClient.companyName,
          imageUrl: data.imageUrl,
          images: data.images,
          postType: data.postType,
          caption: data.caption,
          scheduledDate: data.scheduledDate,
          responsibleUser: responsible?.name || '',
          platform: firstPlatform,
          channels: finalChannels,
          approvalToken: generateShortToken(),
          status: statusUpdate,
          clientComments: commentsUpdate,
          imageSource: data.imageSource || 'external_url',
          imageFileName: data.imageFileName,
          imageSize: data.imageSize,
          imageMimeType: data.imageMimeType,
        }
      });

      // Write audit log
      await tx.auditLog.create({
        data: {
          organizationId: activeOrgId,
          action: auditAction(`PUBLICATION_UPDATED: ${data.companyName}`, membership),
          userId: session.user.id,
          target: record.id
        }
      });
      return record;
    });

    return { success: true, data: mapDbPubToPub(updatedDbPub) };
  } catch (err: unknown) {
    logServerError('Error updating publication:', err);
    const errMsg = actionError(err, 'Erro ao atualizar publicação.');
    return { success: false, error: errMsg };
  }
}

export async function regeneratePublicationApprovalLinkAction(
  publicationId: string
): Promise<{ success: boolean; data?: Publication; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = await getActiveOrganizationId(session);
    const membership = await requireTenantFeature(activeOrgId, 'publications', true);

    if (typeof publicationId !== 'string' || !publicationId) return { success: false, error: 'Publicação não encontrada.' };

    const dbPub = await prisma.publication.findUnique({
      where: { id: publicationId, organizationId: activeOrgId }
    });

    if (!dbPub) {
      return { success: false, error: 'Publicação não encontrada.' };
    }

    if (dbPub.archivedAt || dbPub.status === 'archived') throw new Error('Restaure a publicação antes de gerar um link.');
    const token = generateShortToken();

    const updatedDbPub = await prisma.$transaction(async (tx) => {
      const record = await tx.publication.update({
        where: { id: publicationId, organizationId: activeOrgId },
        data: {
          approvalToken: token,
          status: 'pending_approval',
          clientComments: null,
        }
      });

      // Write audit log
      await tx.auditLog.create({
        data: {
          organizationId: activeOrgId,
          action: auditAction(`PUBLICATION_APPROVAL_LINK_REGENERATED: ${record.companyName}`, membership),
          userId: session.user.id,
          target: record.id
        }
      });
      return record;
    });

    return { success: true, data: mapDbPubToPub(updatedDbPub) };
  } catch (err: unknown) {
    logServerError('Error regenerating publication approval link:', err);
    const errMsg = actionError(err, 'Erro ao regenerar link.');
    return { success: false, error: errMsg };
  }
}

