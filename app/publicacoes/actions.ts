'use server';

import { publicationResponsibles, publicationResponsibleFilter } from '../../lib/publication-responsibles';
import { literal, newest, pageScope, windowFor } from '../../lib/page-query';
import { approvalStatuses, type ViewFilters, viewFilters } from '../../lib/workspace-views';
import { claimIntent } from '../../lib/write-intent';
import { requireTenantFeature, resolveResponsible, requireClientRelation } from '../../lib/authorization';
import { decisionHistory } from '../../lib/publication-history';
import { writeInContext, expectedCompany } from '../../lib/write-context';
import { applyPublicationDecision, reviewSelect, changedReview, missingMedia, approvalUrl, validApprovalToken, approvalExpiry, assertPublicApprovalAvailable } from '../../lib/publication-approval';
import { permissionDecision } from '../../lib/access-policy';
import { serializable } from '../../lib/transaction';
import { civilDate } from '../../lib/civil-date';
import { logServerError, actionError } from '../../lib/action-errors';
import prisma from '../../lib/prisma';
import { getSession } from '../../lib/tenant';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { checkRateLimit, getClientIp } from '../../lib/rate-limit';
import crypto from 'crypto';
import type { Publication, PublicApprovalPublication } from '../../types';
import { Publication as PrismaPublication } from '@prisma/client';
import { measureServerTiming } from '../../lib/performance';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import { browserPublicationUrl, changedPublicationContent, imageDataPattern, publicationChannels, publicationImageLimits, publicationSources, type PublicationCreativeInput } from '../../lib/publication-media';
import { approvalCreativeSignature, mapPublicationCreatives, publicationCreativeSelect, resolveCreativeInputs, saveCreativeInputs } from '../../lib/publication-media-store';
import { validatePublicationImage } from '../../lib/publication-image-server';

// Colunas seguras para servir na rota pública de aprovação (sem login).
// Mantém a lista explícita para nunca vazar organizationId, clientId,
// clientName, responsibleUser, metadados de arquivo, archivedBy, etc.
const PUBLIC_APPROVAL_SELECT = {
  id: true, revision: true, clientId: true, client: { select: { archivedAt: true, status: true } },
  companyName: true,
  caption: true,
  scheduledDate: true,
  status: true,
  approvalToken: true,
  clientComments: true,
  platform: true,
  postType: true,
  images: true,
  creatives: { select: { position: true } },
  imageUrl: true,
  channels: true,
  archivedAt: true,
  createdAt: true,
  organization: { select: { name: true, isActive: true, archivedAt: true, planId: true, features: { select: { publications: true } } } },
} as const;

type PublicApprovalRow = Pick<
  PrismaPublication,
  'id' | 'revision' | 'companyName' | 'caption' | 'scheduledDate' | 'status' | 'approvalToken'
  | 'clientComments' | 'platform' | 'postType' | 'images' | 'imageUrl' | 'channels'
  | 'archivedAt' | 'createdAt'
> & { organization?: { name: string }; creatives?: { position: number }[] };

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
  const imagesArr = publicationSources(dbPub).map((value, position) =>
    dbPub.creatives?.some(item => item.position === position)
      ? `/api/publication-preview/${encodeURIComponent(dbPub.id)}/${position}/${approvalCreativeSignature(dbPub, position)}`
      : browserPublicationUrl(value));

  let channelsArr = parseJsonStringArray(dbPub.channels);
  if (channelsArr.length === 0 && dbPub.platform) {
    channelsArr = [dbPub.platform];
  }

  return {
    id: dbPub.id,
    agencyName: dbPub.organization?.name,
    revision: dbPub.revision,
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
    platform: (dbPub.platform || undefined) as PublicApprovalPublication['platform'],
    postType: dbPub.postType === 'carousel' || dbPub.postType === 'single_image' ? dbPub.postType : undefined,
    images: imagesArr,
    imageUrl: imagesArr[0] || '',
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
function mapDbPubToPub(dbPub: Parameters<typeof mapPublicationCreatives>[0] & PrismaPublication, includeApprovalLink = true): Publication {
  const creatives = mapPublicationCreatives(dbPub);
  const imagesArr = creatives.map(item => item.url);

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
    revision: dbPub.revision,
    organizationId: dbPub.organizationId,
    clientId: dbPub.clientId || '',
    clientName: dbPub.clientName || '',
    companyName: dbPub.companyName || '',
    imageUrl: imagesArr[0] || '',
    images: imagesArr,
    creatives,
    updatedAt: dbPub.updatedAt?.toISOString(),
    postType: (dbPub.postType || 'single_image') as 'single_image' | 'carousel',
    caption: dbPub.caption || '',
    scheduledDate: dbPub.scheduledDate || '',
    status: (dbPub.status || 'pending_approval') as 'pending_approval' | 'approved' | 'changes_requested' | 'archived',
    approvalToken,
    approvalLink: approvalToken ? approvalUrl(approvalToken) : '',
    approvalLinkStatus: dbPub.approvalToken.startsWith('revoked_') ? 'not_created'
      : dbPub.status === 'approved' ? 'approved' : (dbPub.status === 'changes_requested' ? 'changes_requested' : 'active'),
    approvalLinkExpiresAt: expiresAt,
    clientComments: dbPub.clientComments || undefined,
    responsibleUserId: dbPub.responsibleUserId || undefined,
    responsibleUser: dbPub.responsibleUser || '',
    platform: (dbPub.platform || 'instagram') as Publication['platform'],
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

export async function publicationPage(query: { org: string; filters: ViewFilters; focused: string }, requested: number) {
  const { org, focused } = query;
  const { writableFeatures } = await pageScope(org, 'publications');
  const canShare = writableFeatures?.includes('publications') === true;
  const { search, status, person } = viewFilters('publications', query.filters);
  const term = { contains: literal(search), mode: 'insensitive' as const };
  return prisma.$transaction(async tx => {
    const legacy = await publicationResponsibles(tx, org, true);
    const where = { organizationId: org, ...(focused && typeof focused === 'string' ? { id: focused } : {}),
      ...publicationResponsibleFilter(person, legacy),
      ...(search && { OR: [{ companyName: term }, { clientName: term }, { caption: term }] }) };
    const groups = await tx.publication.groupBy({ by: ['status'], where: { ...where, archivedAt: null }, _count: true });
    const counts: Record<string, number> = { all: 0, awaiting_approval: 0, archived: 0 };
    for (const group of groups) {
      counts[group.status] = group._count;
      if (group.status !== 'archived') counts.all += group._count;
      if (approvalStatuses.includes(group.status)) counts.awaiting_approval += group._count;
    }
    counts.archived += await tx.publication.count({ where: { ...where, archivedAt: { not: null } } });
    const info = windowFor(focused ? counts.all + counts.archived : counts[status] ?? 0, requested);
    const state = focused ? {} : status === 'archived' ? { OR: [{ status }, { archivedAt: { not: null } }] }
      : { archivedAt: null, status: status === 'all' ? { not: 'archived' } : status === 'awaiting_approval' ? { in: approvalStatuses } : status };
    const rows = await tx.publication.findMany({ where: { AND: [where, state] }, skip: info.skip, take: info.take,
      orderBy: [...newest()], include: { creatives: { select: publicationCreativeSelect } } });
    return { ...info, counts, legacy, rows: rows.map(row => mapDbPubToPub(row, canShare)) };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function plannerDetail({ org, id }: { org: string; id: string }) {
  await pageScope(org, 'publications');
  if (!id || typeof id !== 'string') throw new Error('Publicação inválida.');
  const row = await prisma.publication.findFirst({ where: { id, organizationId: org, archivedAt: null, status: { not: 'archived' } },
    include: { creatives: { select: publicationCreativeSelect } } });
  if (!row) throw new Error('Publicação indisponível.');
  return { ...windowFor(1, 1), item: mapDbPubToPub(row, false) };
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
        take: 24,
        where: {
          organizationId: activeOrgId,
        },
        orderBy: {
          createdAt: 'desc',
        },
        include: { creatives: { select: publicationCreativeSelect } },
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

type PublicationMutation = {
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
  creativeInputs?: PublicationCreativeInput[];
  expectedVersion?: string;
};

async function validatePublicationMutation(data: PublicationMutation, previous?: PrismaPublication) {
  if (typeof data.caption !== 'string' || !data.caption.trim() || data.caption.length > 10000) throw new Error('Informe uma legenda de até 10.000 caracteres.');
  civilDate(data.scheduledDate);
  if (!['single_image', 'carousel'].includes(data.postType)) throw new Error('Tipo de publicação inválido.');
  if (!Array.isArray(data.channels) || data.channels.length > Object.keys(publicationChannels).length
    || [data.platform, ...data.channels].some(channel => channel && !Object.hasOwn(publicationChannels, channel))) throw new Error('Canais inválidos.');
  if (data.creativeInputs !== undefined) return;
  if (!Array.isArray(data.images)) throw new Error('Mídia inválida.');
  const media = [...new Set([data.imageUrl, ...data.images])].filter(Boolean);
  const previousSources = previous ? publicationSources(previous) : [];
  if (!media.length || media.length > 11 || media.some(value => typeof value !== 'string' || (!previousSources.includes(value) && !browserPublicationUrl(value)))) {
    throw new Error('Informe uma imagem válida ou uma URL HTTPS.');
  }
  if (media.reduce((total, value) => total + value.length, 0) > 900000) throw new Error('As mídias excedem o limite total de envio.');
  for (const value of media) {
    const match = imageDataPattern.exec(value);
    if (!match || previousSources.includes(value)) continue;
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > publicationImageLimits.optimized) throw new Error('A imagem deve ter até 500 KB.');
    const metadata = await validatePublicationImage(buffer);
    if (`image/${metadata.format}` !== match[1].toLowerCase()) throw new Error('Formato de imagem inválido.');
  }
}

export async function createRealPublication(data: PublicationMutation, expectedOrg: string, intent: string): Promise<{ success: boolean; data?: Publication; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const session = await getSession();
    if (!session) return { success: false, error: 'Entre novamente.' };
    const activeOrgId = expectedCompany(session, expectedOrg);
    const membership = await requireTenantFeature(activeOrgId, 'publications', true);
    await validatePublicationMutation(data);
    const token = generateShortToken();

    const firstPlatform = data.platform || (data.channels && data.channels.length > 0 ? data.channels[0] : 'instagram');
    const finalChannels = data.channels && data.channels.length > 0 ? data.channels : [firstPlatform];

    const dbPub = await writeInContext({ session, expectedOrg, membership, clientId: data.clientId }, async tx => {
      const receipt = await claimIntent(tx, activeOrgId, session.user.id, 'publication', intent, data);
      if (receipt.replay) return tx.publication.findFirstOrThrow({
        where: { id: receipt.resultId, organizationId: activeOrgId, clientId: data.clientId },
        include: { creatives: { select: publicationCreativeSelect } },
      });
      const canonicalClient = await requireClientRelation(activeOrgId, data.clientId, tx);
      const responsible = await resolveResponsible(activeOrgId, data.responsibleUser, tx);
      const owner = { organizationId: activeOrgId, userId: membership.userId };
      const resolved = data.creativeInputs !== undefined ? await resolveCreativeInputs(tx, owner, data.creativeInputs, null, data.postType) : null;
      const record = await tx.publication.create({
        data: {
          id: receipt.resultId,
          organizationId: activeOrgId,
          clientId: data.clientId,
          clientName: canonicalClient.contactName || '',
          companyName: canonicalClient.companyName,
          imageUrl: resolved ? resolved.images[0] : data.imageUrl,
          images: resolved?.images ?? data.images,
          postType: data.postType,
          caption: data.caption,
          scheduledDate: data.scheduledDate,
          status: 'pending_approval',
          approvalToken: token,
          responsibleUser: responsible?.name || '', responsibleUserId: responsible?.id ?? null,
          platform: firstPlatform,
          channels: finalChannels,
          imageSource: data.imageSource || 'external_url',
          imageFileName: data.imageFileName,
          imageSize: data.imageSize,
          imageMimeType: data.imageMimeType,
        },
      });
      if (resolved) await saveCreativeInputs(tx, owner, record.id, resolved);

      await tx.auditLog.create({ data: { organizationId: activeOrgId, action: auditAction('PUBLICATION_CREATED', membership), userId: membership.userId, target: record.id } });
      return resolved ? await tx.publication.findUniqueOrThrow({ where: { id: record.id }, include: { creatives: { select: publicationCreativeSelect } } }) : record;
    });

    return { success: true, data: mapDbPubToPub(dbPub) };
  } catch (err: unknown) {
    logServerError('Error creating real publication:', err);
    const errMsg = actionError(err, 'Erro ao criar publicação.');
    return { success: false, error: errMsg };
  }
}

export async function getPublicationByApprovalToken(token: string): Promise<PublicApprovalPublication | null> {
  const result = await readPublicApproval(token);
  return typeof result === 'string' ? null : result;
}

export async function readPublicApproval(token: string): Promise<PublicApprovalPublication | 'expired' | 'retry' | null> {
  if (!isDatabaseDataMode || !validApprovalToken(token)) return null;
  try {
    const ip = await getClientIp();
    if (!(await checkRateLimit(`pub_read:${ip}`, 60, 60_000)).allowed) return 'retry';
    const row = await prisma.publication.findUnique({ where: { approvalToken: token }, select: PUBLIC_APPROVAL_SELECT });
    if (!row) return null;
    // A página pode explicar o vencimento sem receber a publicação.
    if (Date.parse(computeApprovalExpiry(row)) <= Date.now()) return 'expired';
    assertPublicApprovalAvailable(row);
    return mapRowToPublicApproval(row);
  } catch (error) {
    logServerError('publicApproval.read', error);
    if (error && typeof error === 'object' && 'code' in error) throw new Error('Não foi possível carregar a publicação. Tente novamente em instantes.');
    return null;
  }
}

async function decideByToken(token: string, revision: number, status: 'approved' | 'changes_requested', feedback?: string): Promise<{ success: boolean; error?: string }> {
  if (!isDatabaseDataMode || !validApprovalToken(token)) return { success: false, error: 'Link inválido.' };
  if (status === 'changes_requested' && (typeof feedback !== 'string' || !feedback.trim() || feedback.trim().length > 2000)) return { success: false, error: 'Informe uma solicitação entre 1 e 2000 caracteres.' };
  const comments = status === 'changes_requested' ? feedback!.trim() : null;
  try {
    const ip = await getClientIp();
    const limit = await checkRateLimit(`pub_mutate:${ip}`, 10, 60_000);
    if (!limit.allowed) return { success: false, error: `Muitas tentativas. Aguarde ${limit.retryAfterSec}s.` };
    await serializable(async (tx) => {
        const row = await tx.publication.findUnique({ where: { approvalToken: token }, select: {
        ...reviewSelect, approvalToken: true, createdAt: true, client: { select: { status: true, archivedAt: true } },
        organization: { include: { features: true } },
      } });
      if (!row) throw new Error(changedReview);
      assertPublicApprovalAvailable(row);
      const recorded = await applyPublicationDecision(tx, row, { approvalToken: token,
        organization: { isActive: true, archivedAt: null } }, { revision, decision: status, comment: comments });
      if (!recorded) return;
      await tx.auditLog.create({ data: { organizationId: row.organizationId, userId: null,
          action: status === 'approved' ? 'PUBLIC_APPROVAL_APPROVED_EXTERNAL' : 'PUBLIC_APPROVAL_CHANGES_REQUESTED_EXTERNAL', target: row.id, details: { revision } } });
    });
    return { success: true };
  } catch (error) {
    if (error instanceof Error && (error.message === changedReview || error.message === missingMedia || error.message.startsWith('Uma decisão já'))) {
      return { success: false, error: error.message };
    }
    logServerError('publicApproval.decide', error);
    return { success: false, error: 'Não foi possível confirmar a resposta.' };
  }
}

export async function approvePublicationByTokenAction(token: string, revision: number): Promise<{ success: boolean; error?: string }> {
  return decideByToken(token, revision, 'approved');
}
export async function requestPublicationChangesByTokenAction(token: string, feedback: string, revision: number): Promise<{ success: boolean; error?: string }> {
  return decideByToken(token, revision, 'changes_requested', feedback);
}

export async function archivePublication(publicationId: string, expectedOrg: string): Promise<{ success: boolean; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = expectedCompany(session, expectedOrg);
    const membership = await requireTenantFeature(activeOrgId, 'publications', true);

    if (typeof publicationId !== 'string' || !publicationId) return { success: false, error: 'Publicação não encontrada.' };

    const dbPub = await prisma.publication.findUnique({
      where: { id: publicationId, organizationId: activeOrgId }
    });

    if (!dbPub) {
      return { success: false, error: 'Publicação não encontrada.' };
    }

    await writeInContext({ session, expectedOrg, membership }, async tx => {
      await tx.publication.update({
        where: { id: publicationId, organizationId: activeOrgId, archivedAt: null, revision: dbPub.revision },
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

export async function archivePublications(publicationIds: string[], expectedOrg: string): Promise<{ success: boolean; archivedIds?: string[]; error?: string }> {
  if (!isDatabaseDataMode) return { success: false, error: 'Database mode not active.' };
  try {
    const session = await getSession();
    if (!session) return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    const organizationId = expectedCompany(session, expectedOrg);
    const membership = await requireTenantFeature(organizationId, 'publications', true);
    if (!Array.isArray(publicationIds) || !publicationIds.length || publicationIds.length > 200
      || publicationIds.some(id => typeof id !== 'string' || !id || id.length > 128)) {
      return { success: false, error: 'Selecione de 1 a 200 publicações.' };
    }
    const ids = [...new Set(publicationIds)];
    await writeInContext({ session, expectedOrg, membership }, async tx => {
      const rows = await tx.publication.findMany({ where: { organizationId, id: { in: ids } },
        select: { id: true, companyName: true, status: true, archivedAt: true } });
      if (rows.length !== ids.length) throw new Error('A seleção mudou ou contém publicações indisponíveis. Recarregue a página.');
      const active = rows.filter(row => row.status !== 'archived' && !row.archivedAt);
      if (!active.length) return;
      const result = await tx.publication.updateMany({
        where: { organizationId, id: { in: active.map(row => row.id) }, archivedAt: null, status: { not: 'archived' } },
        data: { status: 'archived', archivedAt: new Date(), archivedBy: session.user.id },
      });
      if (result.count !== active.length) throw new Error('A seleção mudou. Recarregue a página.');
      await tx.auditLog.createMany({ data: active.map(row => ({ organizationId, userId: session.user.id,
        action: auditAction(`PUBLICATION_ARCHIVED: ${row.companyName}`, membership), target: row.id })) });
    });
    return { success: true, archivedIds: ids };
  } catch (error) {
    logServerError('publications.archiveMany', error);
    return { success: false, error: actionError(error, 'Erro ao arquivar publicações.') };
  }
}

// Uma decisão comprovada da mesma empresa, cliente e revisão continua válida.
// Para pendências e legado sem prova, impedir decisões de telas anteriores ao arquivo.
function restoredReview(row: Pick<PrismaPublication, 'id' | 'clientId' | 'revision' | 'approvalToken'>,
  decisions: { publicationId: string; clientId: string | null; revision: number | null; decision: string }[]) {
  const terminal = decisions.find(item => item.publicationId === row.id && item.clientId === row.clientId
    && item.revision === row.revision && (item.decision === 'approved' || item.decision === 'changes_requested'));
  return {
    ...(terminal ? { status: terminal.decision } : { status: 'pending_approval', revision: { increment: 1 }, clientComments: null }),
    approvalToken: row.approvalToken.startsWith('revoked_') ? row.approvalToken : generateShortToken(),
    archivedAt: null, archivedBy: null,
  };
}

export async function restorePublications(publicationIds: string[], expectedOrg: string): Promise<{ success: boolean; data?: Publication[]; error?: string }> {
  if (!isDatabaseDataMode) return { success: false, error: 'Database mode not active.' };
  try {
    const session = await getSession();
    if (!session) return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    const organizationId = expectedCompany(session, expectedOrg);
    const membership = await requireTenantFeature(organizationId, 'publications', true);
    if (!Array.isArray(publicationIds) || !publicationIds.length || publicationIds.length > 200
      || publicationIds.some(id => typeof id !== 'string' || !id || id.length > 128)) {
      return { success: false, error: 'Selecione de 1 a 200 publicações.' };
    }
    const ids = [...new Set(publicationIds)];
    const restored = await writeInContext({ session, expectedOrg, membership }, async tx => {
      const rows = await tx.publication.findMany({ where: { organizationId, id: { in: ids } },
        select: { id: true, clientId: true, revision: true, approvalToken: true, companyName: true, status: true, archivedAt: true } });
      if (rows.length !== ids.length) throw new Error('A seleção mudou ou contém publicações indisponíveis. Recarregue a página.');
      const archived = rows.filter(row => row.status === 'archived' || !!row.archivedAt);
      const decisions = archived.length ? await tx.publicationDecision.findMany({
        where: { organizationId, decision: { in: ['approved', 'changes_requested'] },
          OR: archived.map(row => ({ publicationId: row.id, revision: row.revision, clientId: row.clientId })) },
        select: { publicationId: true, clientId: true, revision: true, decision: true },
      }) : [];
      for (const row of archived) {
        const result = await tx.publication.updateMany({ where: { organizationId, id: row.id,
          OR: [{ status: 'archived' }, { archivedAt: { not: null } }] },
          data: restoredReview(row, decisions) });
        if (result.count !== 1) throw new Error('A seleção mudou. Recarregue a página.');
      }
      if (archived.length) await tx.auditLog.createMany({ data: archived.map(row => ({ organizationId, userId: session.user.id,
        action: auditAction(`PUBLICATION_RESTORED: ${row.companyName}`, membership), target: row.id })) });
      return tx.publication.findMany({ where: { organizationId, id: { in: ids } }, include: { creatives: { select: publicationCreativeSelect } } });
    }, { timeout: 30_000 });
    return { success: true, data: restored.map(row => mapDbPubToPub(row)) };
  } catch (error) {
    logServerError('publications.restoreMany', error);
    return { success: false, error: actionError(error, 'Erro ao restaurar publicações.') };
  }
}

export async function restorePublication(publicationId: string, expectedOrg: string): Promise<{ success: boolean; data?: Publication; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = expectedCompany(session, expectedOrg);
    const membership = await requireTenantFeature(activeOrgId, 'publications', true);

    if (typeof publicationId !== 'string' || !publicationId) return { success: false, error: 'Publicação não encontrada.' };

    const dbPub = await prisma.publication.findUnique({
      where: { id: publicationId, organizationId: activeOrgId }
    });

    if (!dbPub) {
      return { success: false, error: 'Publicação não encontrada.' };
    }

    const restored = await writeInContext({ session, expectedOrg, membership }, async tx => {
      const decisions = await tx.publicationDecision.findMany({
        where: { organizationId: activeOrgId, publicationId, clientId: dbPub.clientId, revision: dbPub.revision,
          decision: { in: ['approved', 'changes_requested'] } },
        select: { publicationId: true, clientId: true, revision: true, decision: true },
      });
      const record = await tx.publication.update({
        where: { id: publicationId, organizationId: activeOrgId, revision: dbPub.revision,
          OR: [{ status: 'archived' }, { archivedAt: { not: null } }] },
        data: restoredReview(dbPub, decisions),
        include: { creatives: { select: publicationCreativeSelect } },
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
      return record;
    });

    return { success: true, data: mapDbPubToPub(restored) };
  } catch (err: unknown) {
    logServerError('Error restoring publication:', err);
    const errMsg = actionError(err, 'Erro ao restaurar publicação.');
    return { success: false, error: errMsg };
  }
}

export async function updatePublicationAction(
  publicationId: string,
  data: PublicationMutation,
  expectedOrg: string,
): Promise<{ success: boolean; data?: Publication; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = expectedCompany(session, expectedOrg);
    const membership = await requireTenantFeature(activeOrgId, 'publications', true);
    if (typeof publicationId !== 'string' || !publicationId) return { success: false, error: 'Publicação não encontrada.' };

    const dbPub = await prisma.publication.findUnique({
      where: { id: publicationId, organizationId: activeOrgId },
      include: { creatives: { select: { position: true } } },
    });

    if (!dbPub) {
      return { success: false, error: 'Publicação não encontrada.' };
    }
    if (dbPub.archivedAt) throw new Error('Restaure a publicação antes de editá-la.');
    if (!data.expectedVersion || data.expectedVersion !== dbPub.updatedAt.toISOString()) throw new Error('A publicação mudou. Reabra o editor.');
    if (data.creativeInputs === undefined && dbPub.creatives?.length) throw new Error('Abra a publicação no editor para alterar o criativo.');
    await validatePublicationMutation(data, dbPub);

    const firstPlatform = data.platform || (data.channels && data.channels.length > 0 ? data.channels[0] : 'instagram');
    const finalChannels = data.channels && data.channels.length > 0 ? data.channels : [firstPlatform];

    const updatedDbPub = await writeInContext({ session, expectedOrg, membership, clientId: data.clientId }, async tx => {
      const canonicalClient = await requireClientRelation(activeOrgId, data.clientId, tx);
      const responsible = data.responsibleUser === 'keep' ? undefined : await resolveResponsible(activeOrgId, data.responsibleUser, tx);
      const owner = { organizationId: activeOrgId, userId: membership.userId };
      const resolved = data.creativeInputs !== undefined ? await resolveCreativeInputs(tx, owner, data.creativeInputs, dbPub, data.postType) : null;
      const submitted = {
        clientId: data.clientId, companyName: canonicalClient.companyName,
        imageUrl: resolved ? resolved.images[0] : data.imageUrl, images: resolved?.images ?? data.images,
        postType: data.postType, caption: data.caption, scheduledDate: data.scheduledDate,
        platform: firstPlatform, channels: finalChannels,
      };
      const changed = changedPublicationContent(dbPub, submitted, resolved?.olderLinks, resolved?.links);
      const record = await tx.publication.update({
        where: { id: publicationId, organizationId: activeOrgId, updatedAt: dbPub.updatedAt,
          revision: dbPub.revision, status: dbPub.status, approvalToken: dbPub.approvalToken, archivedAt: null },
        data: {
          ...submitted,
          clientName: canonicalClient.contactName || '',
          ...(responsible !== undefined && { responsibleUser: responsible?.name || '', responsibleUserId: responsible?.id ?? null }),
          updatedAt: new Date(Math.max(Date.now(), dbPub.updatedAt.getTime() + 1)),
          ...(changed ? {
            approvalToken: dbPub.approvalToken.startsWith('revoked_') ? dbPub.approvalToken : generateShortToken(),
            revision: { increment: 1 },
            status: 'pending_approval',
            clientComments: null,
          } : {}),
          imageSource: data.imageSource || 'external_url',
          imageFileName: data.imageFileName,
          imageSize: data.imageSize,
          imageMimeType: data.imageMimeType,
        }
      });
      if (resolved) await saveCreativeInputs(tx, owner, publicationId, resolved);

      // Write audit log
      await tx.auditLog.create({
        data: {
          organizationId: activeOrgId,
          action: auditAction(`PUBLICATION_UPDATED: ${canonicalClient.companyName}`, membership),
          userId: session.user.id,
          target: record.id
        }
      });
      return resolved ? await tx.publication.findUniqueOrThrow({ where: { id: record.id }, include: { creatives: { select: publicationCreativeSelect } } }) : record;
    });

    return { success: true, data: mapDbPubToPub(updatedDbPub) };
  } catch (err: unknown) {
    logServerError('Error updating publication:', err);
    const errMsg = actionError(err, 'Erro ao atualizar publicação.');
    return { success: false, error: errMsg };
  }
}

export async function regeneratePublicationApprovalLinkAction(
  publicationId: string, expectedOrg: string, revision: number, expectedVersion: string
): Promise<{ success: boolean; data?: Publication; error?: string }> {
  if (!isDatabaseDataMode) {
    return { success: false, error: 'Database mode not active.' };
  }

  try {
    const session = await getSession();
    if (!session) {
      return { success: false, error: 'Não autorizado: Sessão não encontrada.' };
    }

    const activeOrgId = expectedCompany(session, expectedOrg);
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

    const updatedDbPub = await writeInContext({ session, expectedOrg, membership, clientId: dbPub.clientId }, async tx => {
      if (dbPub.clientId) await requireClientRelation(activeOrgId, dbPub.clientId, tx);
      if (revision !== dbPub.revision || expectedVersion !== dbPub.updatedAt.toISOString()) throw new Error(changedReview);
      const record = await tx.publication.update({
        where: { id: publicationId, organizationId: activeOrgId, revision, updatedAt: dbPub.updatedAt,
          status: dbPub.status, approvalToken: dbPub.approvalToken, archivedAt: null },
        data: {
          approvalToken: token,
          updatedAt: new Date(Math.max(Date.now(), dbPub.updatedAt.getTime() + 1)),
        },
        include: { creatives: { select: publicationCreativeSelect } },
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


export async function getPublicationHistory(publicationId: string, expectedOrg: string, page: number, clientId?: string) {
  try {
    const session = await getSession();
    if (!session || !publicationId || typeof publicationId !== 'string' || (clientId !== undefined && typeof clientId !== 'string')) return null;
    const organizationId = expectedCompany(session, expectedOrg);
    await requireTenantFeature(organizationId, 'publications');
    return await decisionHistory(prisma, { publicationId, organizationId, clientId }, page);
  } catch { return null; }
}
