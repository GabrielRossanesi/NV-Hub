import assert from 'node:assert/strict';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';

// An explicitly installed local test library is required. This process always
// creates a new in-memory database and never reads DATABASE_URL from the project.
const libraries = process.env.NVHUB_PORTAL_TEST_LIBS;
if (!libraries) throw new Error('Indique o diretório local dos pacotes PGlite em NVHUB_PORTAL_TEST_LIBS.');
const requireFromLab = createRequire(resolve(libraries, '..', 'package.json'));
const { PGlite } = requireFromLab('@electric-sql/pglite');
const { PGLiteSocketServer } = requireFromLab('@electric-sql/pglite-socket');
const { PrismaClient } = await import('@prisma/client');
const { hashPassword } = await import('better-auth/crypto');
const db = new PGlite();
const publications = process.argv.includes('--publications');
let prisma, socket;

try {
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE authenticator; CREATE ROLE nvhub_runtime;');
  const migrations = new URL('../prisma/migrations/', import.meta.url);
  for (const directory of (await readdir(migrations, { withFileTypes: true })).filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    await db.exec(await readFile(new URL(`${directory.name}/migration.sql`, migrations), 'utf8'));
  }
  const rls = await db.query("SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('client_portal_access','client_portal_report','client_portal_brand','ad_portal_snapshot') ORDER BY relname");
  assert.equal(rls.rows.length, 4);
  assert(rls.rows.every(row => row.relrowsecurity));
  const privileges = await db.query("SELECT has_table_privilege('anon', 'client_portal_access', 'SELECT') AS anon, has_table_privilege('authenticated', 'client_portal_report', 'SELECT') AS external, has_table_privilege('nvhub_runtime', 'client_portal_access', 'UPDATE') AS runtime");
  assert.deepEqual(privileges.rows[0], { anon: false, external: false, runtime: true });

  socket = new PGLiteSocketServer({ db, host: '127.0.0.1', port: publications ? 3212 : 0, maxConnections: 10 });
  await socket.start();
  const connectionOptions = publications ? 'sslmode=disable' : 'sslmode=disable&pgbouncer=true&statement_cache_size=0';
  const databaseUrl = `postgresql://postgres:synthetic@${socket.getServerConn()}/postgres?schema=public&${connectionOptions}&connection_limit=1`;
  prisma = new PrismaClient({ datasourceUrl: databaseUrl });
  await prisma.organization.createMany({ data: [{ id: 'portal-org-a', name: 'Agência Sintética', slug: 'portal-qa-a', planId: 'pro' }, { id: 'portal-org-b', name: 'Outra Agência Sintética', slug: 'portal-qa-b', planId: 'pro' }] });
  await prisma.client.createMany({ data: [
    { id: 'portal-client-a', organizationId: 'portal-org-a', companyName: 'Cliente Alfa', portalEnabled: true },
    { id: 'portal-client-b', organizationId: 'portal-org-a', companyName: 'Cliente Beta', portalEnabled: true },
    { id: 'portal-client-c', organizationId: 'portal-org-b', companyName: 'Cliente Gama', portalEnabled: true },
  ] });
  await prisma.companyService.createMany({ data: [
    { id: 'portal-social-a', organizationId: 'portal-org-a', name: 'Social Media', nameKey: 'social media' },
    { id: 'portal-leads-a', organizationId: 'portal-org-a', name: 'Gestão de leads', nameKey: 'gestão de leads' },
    { id: 'portal-report-a', organizationId: 'portal-org-a', name: 'Relatórios', nameKey: 'relatórios' },
  ] });
  await prisma.clientService.createMany({ data: [
    { organizationId: 'portal-org-a', clientId: 'portal-client-a', serviceId: 'portal-social-a', portalModule: 'social' },
    { organizationId: 'portal-org-a', clientId: 'portal-client-a', serviceId: 'portal-leads-a', portalModule: 'leads' },
    { organizationId: 'portal-org-a', clientId: 'portal-client-a', serviceId: 'portal-report-a', portalModule: 'reports' },
  ] });
  await assert.rejects(prisma.clientService.create({ data: { organizationId: 'portal-org-b', clientId: 'portal-client-c', serviceId: 'portal-social-a' } }), { code: 'P2003' });
  const password = 'Local-Portal-Synthetic-Only-2026';
  await prisma.user.createMany({ data: [
    { id: 'portal-user-a', email: 'portal-alfa@example.invalid', name: 'Usuária Alfa', portalOnly: true, emailVerified: true },
    { id: 'portal-user-b', email: 'portal-beta@example.invalid', name: 'Usuário Beta', portalOnly: true, emailVerified: true },
    { id: 'portal-user-c', email: 'portal-gama@example.invalid', name: 'Usuário Gama', portalOnly: true, emailVerified: true },
    { id: 'portal-admin', email: 'portal-agencia@example.invalid', name: 'Agência QA', emailVerified: true },
  ] });
  const credential = await hashPassword(password);
  await prisma.account.createMany({ data: ['portal-user-a', 'portal-user-b', 'portal-user-c', 'portal-admin'].map(userId => ({ userId, accountId: userId, providerId: 'credential', password: credential })) });
  await prisma.member.create({ data: { organizationId: 'portal-org-a', userId: 'portal-admin', role: 'owner' } });
  await prisma.clientPortalAccess.createMany({ data: [
    { id: 'portal-access-a', organizationId: 'portal-org-a', clientId: 'portal-client-a', userId: 'portal-user-a', email: 'portal-alfa@example.invalid', status: 'active', permissions: ['leads', 'editLeads', 'social', 'approve', 'reports', 'export', 'meta'] },
    { id: 'portal-access-b', organizationId: 'portal-org-a', clientId: 'portal-client-b', userId: 'portal-user-b', email: 'portal-beta@example.invalid', status: 'active' },
    { id: 'portal-access-c', organizationId: 'portal-org-b', clientId: 'portal-client-c', userId: 'portal-user-c', email: 'portal-gama@example.invalid', status: 'active' },
    { id: 'portal-access-invite', organizationId: 'portal-org-a', clientId: 'portal-client-a', email: 'portal-invite@example.invalid', inviteHash: createHash('sha256').update('local_lab_portal_invitation_0123456789ABCDEF').digest('hex'), inviteExpiresAt: new Date(Date.now() + 86_400_000), permissions: ['leads'] },
  ] });
  await assert.rejects(prisma.clientPortalAccess.create({ data: { organizationId: 'portal-org-b', clientId: 'portal-client-a', email: 'bad@example.invalid' } }), { code: 'P2003' });
  await prisma.capturedLead.createMany({ data: [
    { id: 'portal-lead-a', organizationId: 'portal-org-a', clientId: 'portal-client-a', externalId: 'fixture-1', name: 'Contato permitido', phone: '11900000000' },
    { id: 'portal-lead-b', organizationId: 'portal-org-a', clientId: 'portal-client-b', externalId: 'fixture-1', name: 'Contato privado Beta' },
    { id: 'portal-lead-c', organizationId: 'portal-org-b', clientId: 'portal-client-c', externalId: 'fixture-1', name: 'Contato privado Gama' },
  ] });
  await prisma.publication.create({ data: { id: 'portal-post-a', organizationId: 'portal-org-a', clientId: 'portal-client-a', imageUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    caption: 'Publicação sintética para aprovação', platform: 'instagram', responsibleUser: 'Agência QA', scheduledDate: new Date().toISOString().slice(0, 10) } });
  await prisma.clientPortalReport.create({ data: { id: 'portal-report-view-a', organizationId: 'portal-org-a', clientId: 'portal-client-a', title: 'Acompanhamento sintético', body: 'Resultado de teste.', periodStart: new Date('2026-12-01'), periodEnd: new Date('2026-12-31'), modules: ['leads'] } });
  assert.equal((await prisma.capturedLead.findMany({ where: { organizationId: 'portal-org-a', clientId: 'portal-client-a' }, select: { id: true } })).map(row => row.id).join(), 'portal-lead-a');
  console.log('All migrations, portal foreign keys, Data API grants and synthetic tenant fixtures verified in disposable PGlite.');

  if (publications) {
    const { testConnectedPublications } = await import('./test-publications-lab.mjs');
    await testConnectedPublications(prisma, databaseUrl, credential);
  } else if (process.argv.includes('--serve')) {
    if (process.argv.includes('--integrity')) {
      await prisma.member.create({ data: { organizationId: 'portal-org-b', userId: 'portal-admin', role: 'admin' } });
      await prisma.task.create({ data: { id: 'integrity-task', organizationId: 'portal-org-a', clientId: 'portal-client-a',
        title: 'Tarefa de integridade', description: 'Original', priority: 'medium', dueDate: new Date() } });
    }
    const financeUsers = [
      { id: 'finance-owner-b', email: 'finance-b@example.invalid', name: 'Financeiro Gama', role: 'owner' },
      { id: 'finance-viewer', email: 'finance-viewer@example.invalid', name: 'Leitor Gama', role: 'viewer' },
    ];
    for (const { role, ...user } of financeUsers) {
      await prisma.user.create({ data: { ...user, emailVerified: true } });
      await prisma.account.create({ data: { userId: user.id, accountId: user.id, providerId: 'credential', password: credential } });
      await prisma.member.create({ data: { organizationId: 'portal-org-b', userId: user.id, role } });
    }
    const expense = { organizationId: 'portal-org-b', kind: 'payable', title: 'Despesa sintética Gama',
      category: 'Serviços', amountCents: 12035, dueDate: new Date() };
    await assert.rejects(prisma.financialTitle.create({ data: { ...expense, clientId: 'portal-client-a' } }), { code: 'P2003' });
    await prisma.financialTitle.create({ data: { ...expense, clientId: 'portal-client-c' } });
    const locator = process.env.NVHUB_PORTAL_TEST_LOCATOR;
    if (!locator) throw new Error('Defina o caminho temporário em NVHUB_PORTAL_TEST_LOCATOR.');
    const { writeFile } = await import('node:fs/promises');
    await mkdir(resolve(locator, '..'), { recursive: true });
    await prisma.$disconnect();
    await writeFile(locator, databaseUrl, { flag: 'wx' });
    console.log('Disposable portal database ready for local UI verification.');
    await new Promise(resolveSignal => { process.once('SIGINT', resolveSignal); process.once('SIGTERM', resolveSignal); });
  }
} finally {
  await prisma?.$disconnect();
  await socket?.stop();
  await db.close();
}
