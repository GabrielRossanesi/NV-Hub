import { fixtureScope } from './synthetic.mjs';
import { requireState } from './gate2b-local.mjs';

export const OWNED_MODELS = ['member','invitation','organizationFeature','auditLog','client','task','taskNote','publication'];
export function validateRunClaim(claim, context) {
  requireState(claim?.runId === context.manifest.authorization.runId && claim.databaseIdentity === context.manifest.databaseIdentity && ['provision','integration','http'].includes(claim.operation), 'gate2c-cleanup-claim-mismatch');
}

// Count only. The bidirectional boundary includes CASCADE and SET NULL effects,
// plus application references without FKs (session, invitation and responsibleUser).
export async function inspectRunBoundary(tx, scope) {
  const orgs = JSON.stringify(scope.organizations), users = JSON.stringify(scope.users);
  const [boundary] = await tx.$queryRawUnsafe(`WITH o AS (SELECT jsonb_array_elements_text($1::jsonb) id), u AS (SELECT jsonb_array_elements_text($2::jsonb) id), edges AS (
    SELECT m."organizationId" org, m."userId" usr FROM public.member m
    UNION ALL SELECT a."organizationId",a."userId" FROM public.audit_log a WHERE a."userId" IS NOT NULL
    UNION ALL SELECT t."organizationId",t."assignedUserId" FROM public.task t WHERE t."assignedUserId" IS NOT NULL
    UNION ALL SELECT n."organizationId",n."authorUserId" FROM public.task_note n WHERE n."authorUserId" IS NOT NULL
    -- responsibleUser is a display name in the application. Only actual user IDs
    -- represent a reference; do not interpret a synthetic name as a foreign ID.
    UNION ALL SELECT c."organizationId",c."responsibleUser" FROM public.client c WHERE EXISTS(SELECT 1 FROM public."user" x WHERE x.id=c."responsibleUser")
    UNION ALL SELECT p."organizationId",p."responsibleUser" FROM public.publication p WHERE EXISTS(SELECT 1 FROM public."user" x WHERE x.id=p."responsibleUser")
    UNION ALL SELECT p."organizationId",p."archivedBy" FROM public.publication p WHERE p."archivedBy" IS NOT NULL
    UNION ALL SELECT g.id,g."archivedBy" FROM public.organization g WHERE g."archivedBy" IS NOT NULL
    UNION ALL SELECT i."organizationId",i."inviterId" FROM public.invitation i
    UNION ALL SELECT s."activeOrganizationId",s."userId" FROM public.session s WHERE s."activeOrganizationId" IS NOT NULL
  ), violations AS (
    SELECT 1 FROM edges WHERE (org IN (SELECT id FROM o)) <> (usr IN (SELECT id FROM u))
    UNION ALL SELECT 1 FROM public.task t JOIN public.client c ON c.id=t."clientId" WHERE t."organizationId"<>c."organizationId" AND (t."organizationId" IN (SELECT id FROM o) OR c."organizationId" IN (SELECT id FROM o))
    UNION ALL SELECT 1 FROM public.publication p JOIN public.client c ON c.id=p."clientId" WHERE p."organizationId"<>c."organizationId" AND (p."organizationId" IN (SELECT id FROM o) OR c."organizationId" IN (SELECT id FROM o))
    UNION ALL SELECT 1 FROM public.task_note n JOIN public.task t ON t.id=n."taskId" WHERE n."organizationId"<>t."organizationId" AND (n."organizationId" IN (SELECT id FROM o) OR t."organizationId" IN (SELECT id FROM o))
  ) SELECT count(*)::int AS violations FROM violations`, orgs, users);
  const [artifacts] = await tx.$queryRawUnsafe(`SELECT (
    (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE 'hml_fail_%') +
    (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND proname LIKE 'hml_fail_%')
  )::int AS count`);
  return {externalRelationships:boundary?.violations,faultArtifacts:artifacts?.count};
}

export async function cleanupSnapshot(tx, runId) {
  const scope = fixtureScope(runId);
  const boundary = await inspectRunBoundary(tx,scope);
  requireState(boundary.externalRelationships === 0, 'gate2c-cleanup-cross-boundary-stop');
  requireState(boundary.faultArtifacts === 0, 'gate2c-fault-artifact-manual-review-required');
  const counts = {};
  for (const model of OWNED_MODELS) counts[model] = await tx[model].count({ where: { organizationId: { in: scope.organizations } } });
  for (const model of ['session','account']) counts[model] = await tx[model].count({ where: { userId: { in: scope.users } } });
  counts.verification = await tx.verification.count({ where: { identifier: { in: scope.emails } } });
  counts.user = await tx.user.count({ where: { id: { in: scope.users } } });
  counts.organization = await tx.organization.count({ where: { id: { in: scope.organizations } } });
  return { scope, counts };
}

export async function cleanupRun(client, runId, apply = false) {
  return client.$transaction(async tx => {
    if (!apply) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '15s'");
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '3s'");
    if (apply) {
      // Short lock blocks all concurrent writers while checking/deleting this run.
      // No global DELETE/TRUNCATE; lock failure aborts the entire transaction.
      await tx.$executeRawUnsafe('LOCK TABLE public."user",public.session,public.account,public.verification,public.organization,public.member,public.invitation,public.organization_feature,public.audit_log,public.client,public.task,public.task_note,public.publication IN SHARE ROW EXCLUSIVE MODE');
    }
    const before = await cleanupSnapshot(tx, runId);
    if (apply) {
      const orgWhere = { organizationId: { in: before.scope.organizations } };
      for (const model of ['taskNote','auditLog','publication','task','client','invitation','member','organizationFeature']) await tx[model].deleteMany({ where: orgWhere });
      for (const model of ['session','account']) await tx[model].deleteMany({ where: { userId: { in: before.scope.users } } });
      await tx.verification.deleteMany({ where: { identifier: { in: before.scope.emails } } });
      await tx.user.deleteMany({ where: { id: { in: before.scope.users } } });
      await tx.organization.deleteMany({ where: { id: { in: before.scope.organizations } } });
      const after = await cleanupSnapshot(tx, runId);
      requireState(Object.values(after.counts).every(n => n === 0), 'gate2c-cleanup-residual-stop');
      return { before: before.counts, after: after.counts, databaseWritesPerformed: true };
    }
    return { before: before.counts, databaseWritesPerformed: false };
  }, { maxWait: 10000, timeout: 60000, isolationLevel: 'Serializable' });
}
