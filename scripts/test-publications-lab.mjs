import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import sharp from 'sharp';

export async function testConnectedPublications(prisma, databaseUrl, credential) {
  const remoteUrl = 'https://www.gstatic.com/webp/gallery/1.jpg';
  await prisma.publication.createMany({ data: [
    { id: 'pub-capture-legacy', organizationId: 'portal-org-a', clientId: 'portal-client-a', companyName: 'Cliente Alfa', caption: 'Criativo legado para recuperação', platform: 'instagram', responsibleUser: 'Agência QA', scheduledDate: '2026-12-09', imageUrl: remoteUrl, images: [remoteUrl] },
    { id: 'pub-closed-legacy', organizationId: 'portal-org-a', clientId: 'portal-client-a', companyName: 'Cliente Alfa', caption: 'Origem indisponível para recuperação', platform: 'instagram', responsibleUser: 'Agência QA', scheduledDate: '2026-12-09', imageUrl: 'https://example.invalid/indisponivel.png' },
    { id: 'pub-private-b', organizationId: 'portal-org-b', clientId: 'portal-client-c', companyName: 'Cliente Gama', caption: 'Publicação privativa B', platform: 'instagram', responsibleUser: '', scheduledDate: '2026-12-09' },
  ] });
  await prisma.user.create({ data: { id: 'pub-agency-b', email: 'publicacoes-b@example.invalid', name: 'Agência B', emailVerified: true } });
  await prisma.account.create({ data: { userId: 'pub-agency-b', accountId: 'pub-agency-b', providerId: 'credential', password: credential } });
  await prisma.member.create({ data: { userId: 'pub-agency-b', organizationId: 'portal-org-b', role: 'owner' } });
  const width = 32, height = 32;
  const content = await sharp({ create: { width, height, channels: 3, background: '#bb44a8' } }).webp().toBuffer();
  const hash = createHash('sha256').update(content).digest('hex');
  const old = new Date(Date.now() - 9 * 86400_000);
  await prisma.publicationAsset.createMany({ data: ['portal-org-a', 'portal-org-b'].map(organizationId => ({
    organizationId, hash, content, width, height, bytes: content.length, touchedAt: old,
  })) });
  await prisma.publicationMediaDraft.create({ data: { organizationId: 'portal-org-a', assetHash: hash,
    userId: 'portal-admin', source: 'upload', expiresAt: old } });

  // The PGlite bridge bundled with this workspace accepts a single active SQL
  // connection. Release it between CLI runs, then share the app's Prisma client
  // with the browser verifier and its fixture assertions.
  await prisma.$disconnect();
  process.env.NVHUB_PUBLICATION_MAINTENANCE_DATABASE_URL = databaseUrl;
  const originalArgv = process.argv;
  try {
    for (const [index, options] of [['recover'], ['recover', '--apply'], ['recover'], ['orphans'], ['orphans', '--apply']].entries()) {
      process.argv = [originalArgv[0], 'publication-media-maintenance.mjs', options[0], '--organization', 'portal-org-a', '--limit', '12', ...options.slice(1)];
      await import('./publication-media-maintenance.mjs?test=' + index);
      assert(!process.exitCode, 'A manutenção do laboratório falhou.');
    }
  } finally {
    process.argv = originalArgv;
  }
  assert.equal(await prisma.publicationMedia.count({ where: { organizationId: 'portal-org-a', publicationId: 'pub-capture-legacy' } }), 1);
  assert.equal(await prisma.publicationAsset.count({ where: { organizationId: 'portal-org-a', hash } }), 0);
  assert.equal(await prisma.publicationAsset.count({ where: { organizationId: 'portal-org-b', hash } }), 1);
  assert.equal(await prisma.publicationMediaDraft.count({ where: { organizationId: 'portal-org-a', assetHash: hash } }), 0);

  const origin = 'http://127.0.0.1:3199';
  process.env.DATABASE_URL = databaseUrl;
  process.env.DIRECT_URL = databaseUrl;
  process.env.BETTER_AUTH_URL = origin;
  process.env.NEXT_PUBLIC_APP_URL = origin;
  process.env.BETTER_AUTH_SECRET = 'for-connected-qa-nvhub-local-ephemeral-database';
  process.env.NEXT_PUBLIC_DATA_MODE = 'database';
  process.env.NODE_ENV = 'production';
  process.env.NVHUB_PUBLICATIONS_TEST_ORIGIN = origin;
  process.env.NVHUB_PUBLICATIONS_TEST_DATABASE_URL = databaseUrl;
  globalThis.prisma = prisma;
  const { default: next } = await import('next');
  const app = next({ dev: false, hostname: '127.0.0.1', port: 3199, dir: process.cwd() });
  await app.prepare();
  const server = createServer(app.getRequestHandler());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(3199, '127.0.0.1', resolve);
  });
  try {
    await import('./test-publications-connected.mjs');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await app.close();
    delete globalThis.prisma;
  }
}
