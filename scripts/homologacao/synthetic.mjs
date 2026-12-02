import { randomBytes } from 'node:crypto';
import { HomologationError } from './guard.mjs';

export const ORGANIZATIONS = ['A', 'B', 'C', 'suspended', 'disabled', 'quota'];
export const USERS = ['ownerA', 'adminA', 'memberA', 'viewerA', 'ownerB', 'memberB', 'ownerC', 'adminC', 'memberC', 'viewerC', 'outsider', 'operator', 'temporary'];
export function fixtureScope(runId) {
  const id = identifiers(runId);
  return { runId, organizations: ORGANIZATIONS.map(id), users: USERS.map(id), emails: USERS.map(key => `${id(key)}@example.invalid`.toLowerCase()) };
}

export function identifiers(runId) {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(runId)) throw new HomologationError('synthetic-run-uuid-required');
  const prefix = `hml_${runId.replaceAll('-', '').toLowerCase()}`;
  return key => `${prefix}_${key}`;
}
export const controlledToken = (ageHours = 0) => `approval_${(Date.now() - ageHours * 3600000).toString(36)}_${randomBytes(24).toString('hex')}`;

// Somente chamado por entrypoints após guard, preflight e consumo da autorização.
// Fresh UUID only. Never reset users, sessions, passwords or approval tokens of an earlier run.
export async function provision(client, context) {
  const { hashPassword } = await import('better-auth/crypto');
  const id = identifiers(context.manifest.authorization.runId);
  const password = await hashPassword(context.secrets.HOMOLOG_TEST_PASSWORD);
  const flags = { leads: false, clients: true, proposals: false, contracts: false, charges: false, onboarding: false, publications: true, tasks: true, history: false, team: true, financial: false };
  const users = USERS;
  await client.$transaction(async tx => {
    const scope = fixtureScope(context.manifest.authorization.runId);
    // Serialize provision of this namespace, including across independent processes.
    await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))::text', scope.runId);
    if (await tx.organization.count({ where: { OR: [{ id: { in: scope.organizations } }, { slug: { in: ORGANIZATIONS.map(key => id(key).replaceAll('_', '-')) } }] } }) || await tx.user.count({ where: { OR: [{ id: { in: scope.users } }, { email: { in: scope.emails } }] } })) throw new HomologationError('fresh-test-namespace-required');
    for (const key of ORGANIZATIONS) {
      const data = { name: `HOMOLOGAÇÃO SINTÉTICA ${key}`, slug: id(key).replaceAll('_', '-'), planId: key === 'quota' ? 'starter' : 'pro', isActive: key !== 'suspended', archivedAt: null };
      await tx.organization.create({ data: { id: id(key), ...data } });
      const feature = { ...flags, publications: key !== 'B' && key !== 'quota' };
      if (key === 'disabled') Object.keys(feature).forEach(name => { feature[name] = false; });
      await tx.organizationFeature.create({ data: { id: id(`features_${key}`), organizationId: id(key), ...feature } });
    }
    for (const key of users) {
      // Better Auth's installed adapter lowercases email before lookup.
      const data = { name: `HOMOLOG ${key}`, email: `${id(key)}@example.invalid`.toLowerCase(), emailVerified: true, mustChangePassword: key === 'temporary', platformRole: key === 'operator' ? 'operator' : null };
      await tx.user.create({ data: { id: id(key), ...data } });
      await tx.account.create({ data: { id: id(`account_${key}`), userId: id(key), providerId: 'credential', accountId: id(key), password } });
    }
    for (const [key, organization, role] of [['ownerA', 'A', 'owner'], ['adminA', 'A', 'admin'], ['memberA', 'A', 'member'], ['viewerA', 'A', 'viewer'], ['temporary', 'A', 'member'], ['ownerB', 'B', 'owner'], ['memberB', 'B', 'member'], ['ownerC', 'C', 'owner'], ['adminC', 'C', 'admin'], ['memberC', 'C', 'member'], ['viewerC', 'C', 'viewer'], ['ownerA', 'quota', 'owner'], ['ownerA', 'suspended', 'owner'], ['ownerA', 'disabled', 'owner']]) {
      await tx.member.create({ data: { id: id(`membership_${organization}_${key}`), organizationId: id(organization), userId: id(key), role } });
    }
    for (const organization of ['A', 'B', 'C', 'quota']) for (const number of organization === 'quota' ? [1, 2, 3] : [1]) {
      const archived = organization === 'quota' && number === 3;
      const data = { organizationId: id(organization), companyName: `HOMOLOG cliente ${organization} ${number}`, contactName: 'Contato sintético', email: `${id(`client_${organization}_${number}`)}@example.invalid`, status: archived ? 'archived' : 'active', archivedAt: archived ? new Date() : null };
      await tx.client.create({ data: { id: id(`client_${organization}_${number}`), ...data } });
    }
    for (const organization of ['A', 'B', 'C']) {
      const data = { organizationId: id(organization), clientId: id(`client_${organization}_1`), assignedUserId: id(`member${organization}`), title: `HOMOLOG tarefa ${organization}`, status: 'pending', priority: 'medium', dueDate: new Date('2026-10-09T00:00:00Z'), archivedAt: null };
      await tx.task.create({ data: { id: id(`task_${organization}`), ...data } });
      const note = { organizationId: id(organization), taskId: id(`task_${organization}`), authorUserId: id(`member${organization}`), authorName: `HOMOLOG member${organization}`, content: 'Observação sintética de homologação' };
      await tx.taskNote.create({ data: { id: id(`note_${organization}`), ...note } });
      const publication = { organizationId: id(organization), clientId: id(`client_${organization}_1`), companyName: `HOMOLOG cliente ${organization}`, caption: `HOMOLOG publicação ${organization}`, imageUrl: `${context.manifest.appOrigin}/icon.svg`, images: [], scheduledDate: '2026-10-09', status: 'pending_approval', responsibleUser: `HOMOLOG member${organization}`, platform: 'instagram', channels: ['instagram'], approvalToken: controlledToken(), archivedAt: null, clientComments: null };
      await tx.publication.create({ data: { id: id(`publication_${organization}`), ...publication } });
      await tx.auditLog.create({ data: { id: id(`audit_${organization}`), organizationId: id(organization), userId: id(`owner${organization}`), action: 'homolog.synthetic.fixture', target: id(`publication_${organization}`) } });
    }
  }, { maxWait: 10000, timeout: 60000 });
  return { id, users };
}
