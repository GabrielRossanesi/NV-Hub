import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

const libraries = process.env.NVHUB_PORTAL_TEST_LIBS;
if (!libraries) throw new Error('Informe o diretório do PGlite em NVHUB_PORTAL_TEST_LIBS.');
const { PGlite } = createRequire(resolve(libraries, '..', 'package.json'))('@electric-sql/pglite');
const db = new PGlite();
const root = new URL('../prisma/migrations/', import.meta.url);
try {
  await db.exec('CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE authenticator; CREATE ROLE nvhub_runtime;');
  for (const migration of (await readdir(root, { withFileTypes: true })).filter(item => item.isDirectory()).map(item => item.name).sort()) {
    await db.exec(await readFile(new URL(`${migration}/migration.sql`, root), 'utf8'));
  }
  const privileges = await db.query(`
    SELECT relname, relrowsecurity, has_table_privilege('anon', oid, 'SELECT') AS anon,
      has_table_privilege('authenticated', oid, 'SELECT') AS authenticated,
      has_table_privilege('nvhub_runtime', oid, 'SELECT') AS runtime
    FROM pg_class WHERE relname IN ('publication_asset', 'publication_media', 'publication_media_draft')
  `);
  assert.equal(privileges.rows.length, 3);
  for (const row of privileges.rows) assert(row.relrowsecurity && !row.anon && !row.authenticated && row.runtime);
  await db.exec(`
    INSERT INTO public.organization (id, name, slug, "updatedAt") VALUES ('org-a','QA A','qa-a',now()), ('org-b','QA B','qa-b',now());
    INSERT INTO public.publication (id, "organizationId", "imageUrl", images, caption, "scheduledDate", "approvalToken", "responsibleUser", platform, "updatedAt")
    VALUES ('post-a','org-a','https://example.com/arquivo.png','["https://example.com/arquivo.png"]','A','2026-12-09','token-a','','instagram',now()),
           ('post-b','org-b',NULL,'[""]','B','2026-12-09','token-b','','instagram',now());
  `);
  const content = await sharp({ create: { width: 36, height: 24, channels: 3, background: '#a38944' } }).webp().toBuffer();
  const hash = createHash('sha256').update(content).digest('hex');
  const args = [hash, content.toString('hex'), content.length];
  const asset = `INSERT INTO public.publication_asset ("organizationId", hash, content, bytes, width, height)
    VALUES ($4, $1, decode($2,'hex'), $3, 36, 24) ON CONFLICT ("organizationId", hash) DO NOTHING`;
  await db.query(asset, [...args, 'org-a']);
  await db.query(asset, [...args, 'org-a']);
  assert.equal((await db.query('SELECT hash FROM public.publication_asset')).rows.length, 1);
  await assert.rejects(db.query(`INSERT INTO public.publication_asset ("organizationId", hash, content, bytes, width, height)
    VALUES ('org-a', repeat('a',64), decode(repeat('00',512001), 'hex'), 512001, 32, 32)`), { code: '23514' });
  await assert.rejects(db.query(`INSERT INTO public.publication_media ("publicationId", "organizationId", position, "assetHash", source)
    VALUES ('post-b','org-b',0,$1,'upload')`, [hash]), { code: '23503' });
  await assert.rejects(db.query(`INSERT INTO public.publication_media ("publicationId", "organizationId", position, "assetHash", source)
    VALUES ('post-b','org-a',0,$1,'upload')`, [hash]), { code: '23503' });
  await db.query(asset, [...args, 'org-b']);
  assert.equal((await db.query('SELECT hash FROM public.publication_asset')).rows.length, 2);
  await db.query(`INSERT INTO public.publication_media ("publicationId", "organizationId", position, "assetHash", source)
    VALUES ('post-a','org-a',0,$1,'external_url')`, [hash]);
  const [image] = (await db.query(`SELECT p."imageUrl", encode(a.content, 'hex') AS media FROM public.publication AS p
    JOIN public.publication_media m ON m."publicationId" = p.id JOIN public.publication_asset a
      ON a."organizationId" = m."organizationId" AND a.hash = m."assetHash" WHERE p.id = 'post-a'`)).rows;
  assert.equal(image.imageUrl, 'https://example.com/arquivo.png');
  assert.equal(image.media, content.toString('hex'));
  await assert.rejects(db.exec(`DELETE FROM public.publication_asset WHERE "organizationId" = 'org-a'`), { code: '23503' });
  await db.query(`INSERT INTO public.publication_media_draft (id, "userId", "organizationId", "assetHash", source, "expiresAt")
    VALUES ('draft-b','person-b','org-b',$1,'upload', now()+interval '1 day')`, [hash]);
  await assert.rejects(db.exec(`DELETE FROM public.publication_asset WHERE "organizationId" = 'org-b'`), { code: '23503' });
  const candidate = (await db.query(`SELECT a.hash FROM public.publication_asset a
    WHERE NOT EXISTS (SELECT 1 FROM public.publication_media m WHERE m."organizationId" = a."organizationId" AND m."assetHash" = a.hash)
      AND NOT EXISTS (SELECT 1 FROM public.publication_media_draft d WHERE d."organizationId" = a."organizationId" AND d."assetHash" = a.hash)`)).rows;
  assert.equal(candidate.length, 0);
  await db.exec(`DELETE FROM public.organization WHERE id = 'org-b'`);
  assert.equal((await db.query('SELECT hash FROM public.publication_asset')).rows.length, 1);
  console.log('Migrations, RLS, permissões SQL, limite binário, deduplicação por empresa e integridade de referências verificados em PostgreSQL descartável.');
} finally {
  await db.close();
}
