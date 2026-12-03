'use server';

import { randomUUID } from 'node:crypto';
import { getSession, getActiveOrganizationId } from '../../lib/tenant';
import { getCurrentDatabaseTenantContext } from '../../lib/tenant-context-actions';
import { actionError, logServerError } from '../../lib/action-errors';
import prisma from '../../lib/prisma';
import { serializable } from '../../lib/transaction';
import { viewFilters, viewModules, type ViewFilters, type ViewModule, type SavedView } from '../../lib/workspace-views';

type WorkspaceState = { views: Partial<Record<ViewModule, SavedView[]>>; defaultViews: Partial<Record<ViewModule, string>>; resolved: string[] };
type WorkspaceChange = { kind: 'save'; module: ViewModule; name: string; filters: ViewFilters }
  | { kind: 'delete'; module: ViewModule; id: string }
  | { kind: 'default'; module: ViewModule; id: string | null }
  | { kind: 'resolve'; id: string; resolved: boolean };

function parseState(value: unknown): WorkspaceState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { views: {}, defaultViews: {}, resolved: [] };
  const state = value as Partial<WorkspaceState>;
  const views: WorkspaceState['views'] = {};
  const defaultViews: WorkspaceState['defaultViews'] = {};
  for (const area of viewModules) {
    const items = state.views?.[area];
    if (Array.isArray(items)) views[area] = items.slice(0, 12);
    const id = state.defaultViews?.[area];
    if (id && views[area]?.some(view => view.id === id)) defaultViews[area] = id;
  }
  return { views, defaultViews, resolved: Array.isArray(state.resolved) ? state.resolved.filter(id => typeof id === 'string').slice(-500) : [] };
}

async function getMembership(workspaceId: string) {
  const session = await getSession();
  const context = await getCurrentDatabaseTenantContext();
  if (!session || !context || context.supportMode || workspaceId !== context.organization.id || workspaceId !== await getActiveOrganizationId(session)) {
    throw new Error('Abra novamente o espaço de trabalho para continuar.');
  }
  return { context, userId: session.user.id };
}

export async function getWorkspaceState(workspaceId: string) {
  try {
    const { userId } = await getMembership(workspaceId);
    const member = await prisma.member.findUnique({ where: { organizationId_userId: { organizationId: workspaceId, userId } }, select: { workspaceState: true, disabledAt: true } });
    return parseState(member && !member.disabledAt ? member.workspaceState : null);
  } catch {
    return parseState(null);
  }
}

export async function changeWorkspaceState(workspaceId: string, change: WorkspaceChange) {
  try {
    const { context, userId } = await getMembership(workspaceId);
    const state = await serializable(async tx => {
      const where = { organizationId_userId: { organizationId: workspaceId, userId } };
      const member = await tx.member.findUniqueOrThrow({ where, select: { workspaceState: true, disabledAt: true } });
      if (member.disabledAt) throw new Error('Seu vínculo está desativado.');
      const current = parseState(member.workspaceState);
      if (change.kind === 'resolve') {
        if (!/^(task|publication|lead):[a-z0-9-]{1,80}:(late|due|assigned|revision|approval)(?::[a-z0-9-]{1,36})?$/i.test(change.id) || typeof change.resolved !== 'boolean') throw new Error('Pendência inválida.');
        current.resolved = current.resolved.filter(id => id !== change.id);
        if (change.resolved) current.resolved.push(change.id);
        current.resolved = current.resolved.slice(-500);
      } else {
        const { module } = change;
        if (!viewModules.includes(module) || !context.features[module]) throw new Error('Este módulo está indisponível.');
        const views = current.views[module] ?? [];
        if (change.kind === 'save') {
          const name = typeof change.name === 'string' ? change.name.trim() : '';
          if (!name || name.length > 60) throw new Error('Informe um nome de até 60 caracteres.');
          const previous = views.find(item => item.name.toLowerCase() === name.toLowerCase());
          if (views.length >= 12 && !previous) throw new Error('Exclua uma visão para salvar outra.');
          current.views[module] = [...views.filter(item => item.id !== previous?.id), { id: previous?.id ?? randomUUID(), name, filters: viewFilters(module, change.filters) }];
        } else if (change.kind === 'delete') {
          current.views[module] = views.filter(item => item.id !== change.id);
          if (current.defaultViews[module] === change.id) delete current.defaultViews[module];
        } else if (change.kind === 'default') {
          if (change.id === null) delete current.defaultViews[module];
          else if (views.some(view => view.id === change.id)) current.defaultViews[module] = change.id;
          else throw new Error('Selecione uma visão salva.');
        } else {
          throw new Error('Ação inválida.');
        }
      }
      await tx.member.update({ where, data: { workspaceState: current } });
      return current;
    });
    return { ok: true as const, state };
  } catch (error) {
    logServerError('workspace.preferences', error);
    return { ok: false as const, error: actionError(error, 'Não foi possível salvar sua preferência.') };
  }
}
