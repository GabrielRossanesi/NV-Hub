import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';

// Connect only to the disposable portal fixtures and their local HTTP server.
const origin = process.env.NVHUB_PUBLICATIONS_TEST_ORIGIN;
const database = process.env.NVHUB_PUBLICATIONS_TEST_DATABASE_URL;
const libraries = process.env.NVHUB_PUBLICATIONS_TEST_LIBS;
const executablePath = process.env.NVHUB_PUBLICATIONS_TEST_BROWSER;
const evidence = process.env.NVHUB_PUBLICATIONS_TEST_EVIDENCE;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin || '') || !database || new URL(database).hostname !== '127.0.0.1' || !libraries || !executablePath) {
  throw new Error('Informe o servidor, o banco de testes em loopback e os caminhos do Playwright e do navegador.');
}

const db = globalThis.prisma ?? new PrismaClient({ datasourceUrl: database });
const { chromium } = createRequire(resolve(libraries, '..', 'package.json'))('playwright-core');
const password = 'Local-Portal-Synthetic-Only-2026';
const originalUrl = 'https://www.gstatic.com/webp/gallery/1.jpg';
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const caption = `Publicação conectada QA ${Date.now()}`;
let browser;

async function context() {
  const result = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  result.setDefaultTimeout(45_000);
  // The browser cannot fetch any external asset. A working remote preview
  // therefore proves that the app is delivering its own stored file.
  await result.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
  return result;
}

async function login(current, email, path = '/login') {
  const page = await current.newPage();
  await page.goto(origin + path);
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: /^Entrar/ }).click();
  await page.waitForURL(url => url.pathname !== path);
  return page;
}

async function mediaResponse(current, path) {
  const response = await current.request.get(new URL(path, origin).href, { maxRedirects: 0 });
  assert.equal(response.status(), 200);
  assert.equal(response.headers()['content-type'], 'image/webp');
  return response;
}

try {
  assert.equal(await db.organization.count({ where: { id: { in: ['portal-org-a', 'portal-org-b'] } } }), 2);
  browser = await chromium.launch({ executablePath, headless: true });
  const agency = await context();
  const panel = await login(agency, 'portal-agencia@example.invalid');
  await panel.goto(`${origin}/publicacoes?nova=1&data=${today}`);
  const dialog = panel.getByRole('dialog');
  await dialog.getByLabel('Cliente', { exact: true }).selectOption('portal-client-a');
  await dialog.getByLabel('Tipo de publicação').selectOption('carousel');
  await dialog.getByLabel('Legenda', { exact: true }).fill(caption);
  await dialog.getByRole('button', { name: 'YouTube Shorts', exact: true }).click();
  await dialog.getByRole('button', { name: 'URL externa', exact: true }).click();
  await dialog.getByLabel('URL da mídia', { exact: true }).fill(originalUrl);
  await dialog.getByRole('button', { name: 'Adicionar URL', exact: true }).click();
  await dialog.getByText('1. Imagem externa', { exact: true }).waitFor();
  const bytes = await sharp({ create: { width: 600, height: 800, channels: 4, background: '#875719ab' } }).png().toBuffer();
  await dialog.getByRole('button', { name: 'Upload local', exact: true }).click();
  await dialog.locator('input[type=file]').setInputFiles({ name: 'transparencia.png', mimeType: 'image/png', buffer: bytes });
  await dialog.getByText('2. transparencia.webp', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Cadastrar publicação', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const saved = await db.publication.findFirstOrThrow({ where: { organizationId: 'portal-org-a', caption },
    include: { creatives: { orderBy: { position: 'asc' } } } });
  assert.deepEqual(saved.images, [originalUrl, '']);
  assert.deepEqual(saved.creatives.map(item => item.source), ['external_url', 'upload']);
  const recovered = await db.publicationMedia.findFirst({ where: { publicationId: 'pub-capture-legacy', organizationId: 'portal-org-a' } });
  if (recovered) assert.equal(recovered.assetHash, saved.creatives[0].assetHash);
  const panelMedia = `/api/publications/media/${saved.id}/0`;
  const optimized = await mediaResponse(agency, panelMedia);
  const cached = await agency.request.get(origin + panelMedia, { headers: { 'If-None-Match': optimized.headers().etag } });
  assert.equal(cached.status(), 304);
  const card = panel.locator('article').filter({ hasText: caption });
  await card.locator(`img[src="${panelMedia}"]`).waitFor({ state: 'visible' });
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await panel.addStyleTag({ content: 'nextjs-portal {display:none!important}' });
    await panel.screenshot({ path: join(evidence, 'depois-painel-captura-externa.png'), animations: 'disabled' });
  }

  const other = await context();
  await login(other, 'publicacoes-b@example.invalid');
  assert.equal((await other.request.get(origin + panelMedia)).status(), 404);
  await other.close();

  await card.locator('summary').click();
  const approvalLink = await card.getByRole('link', { name: 'Abrir link', exact: true }).getAttribute('href');
  const publicContext = await context();
  const approval = await publicContext.newPage();
  await approval.goto(new URL(approvalLink, origin).href);
  const requestChanges = approval.getByRole('button', { name: 'Solicitar ajustes', exact: true });
  await requestChanges.click();
  const signed = await approval.locator('img[src^="/api/publication-preview/"]').first().getAttribute('src');
  await mediaResponse(publicContext, signed);
  const comment = approval.getByLabel('Quais ajustes você gostaria de solicitar?');
  await comment.fill('Revisão sintética.');
  await approval.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await requestChanges.click();
  assert.equal(await comment.inputValue(), 'Revisão sintética.');
  await approval.route('**/a', route => route.abort(), { times: 1 });
  await approval.getByRole('button', { name: 'Enviar solicitação', exact: true }).click();
  await approval.getByRole('alert').waitFor();
  assert.equal(await comment.inputValue(), 'Revisão sintética.');
  await approval.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
  await approval.getByRole('heading', { name: 'Ajustes solicitados', exact: true }).waitFor();
  assert.equal(await requestChanges.count(), 0);
  await approval.reload();
  await approval.getByText('Revisão sintética.', { exact: true }).waitFor();
  assert.equal(await approval.getByRole('button', { name: 'Aprovar publicação' }).count(), 0);

  const portal = await context();
  const customer = await login(portal, 'portal-alfa@example.invalid', '/portal/entrar');
  await customer.goto(`${origin}/portal/area/portal-access-a/social/${saved.id}`);
  await customer.getByRole('heading', { name: 'Detalhes da publicação', exact: true }).waitFor();
  await mediaResponse(portal, `/api/portal/portal-access-a/media/${saved.id}/0`);
  assert.equal((await portal.request.get(`${origin}/api/portal/portal-access-b/media/${saved.id}/0`)).status(), 404);

  await panel.goto(`${origin}/publicacoes?publicacao=${saved.id}`);
  await card.getByRole('button', { name: 'Editar', exact: true }).click();
  await dialog.getByLabel('Legenda', { exact: true }).fill(caption + ' editada');
  await dialog.getByRole('button', { name: 'Salvar alterações', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal((await publicContext.request.get(new URL(signed, origin).href)).status(), 404);
  const edited = await db.publication.findUniqueOrThrow({ where: { id: saved.id }, include: { creatives: true } });
  assert.equal(edited.status, 'pending_approval');
  assert.equal(edited.creatives.length, 2);
  assert.equal(await db.publicationMediaDraft.count({ where: { organizationId: 'portal-org-a', userId: 'portal-admin' } }), 0);
  await customer.reload();
  await customer.getByRole('button', { name: 'Aprovar', exact: true }).click();
  await customer.getByText('Aprovação registrada', { exact: true }).waitFor();
  assert.equal((await db.publication.findUniqueOrThrow({ where: { id: saved.id } })).status, 'approved');
  await panel.goto(origin + '/tarefas');
  await panel.getByRole('button', { name: new RegExp(caption) }).first().click();
  const planner = panel.getByRole('dialog', { name: 'Detalhes da publicação' });
  await planner.getByRole('link', { name: 'Gerenciar publicação', exact: true }).waitFor();
  await planner.locator(`img[src="${panelMedia}"]`).waitFor({ state: 'visible' });
  const second = await db.publication.create({ data: { organizationId: 'portal-org-a', clientId: 'portal-client-a',
    companyName: 'Cliente Alfa', caption: caption + ' segunda', scheduledDate: today, responsibleUser: '', platform: 'instagram' } });
  await panel.goto(origin + '/publicacoes');
  const search = panel.getByRole('searchbox', { name: 'Buscar publicações' });
  await search.fill(caption);
  await panel.getByRole('button', { name: 'Selecionar publicações', exact: true }).click();
  await panel.getByRole('button', { name: 'Selecionar resultados (2)', exact: true }).click();
  assert.equal(await panel.getByRole('checkbox', { checked: true }).count(), 2);
  await search.fill(caption + ' segunda');
  assert.equal(await panel.getByRole('checkbox').count(), 0, 'Mudar filtros cancela a seleção');
  await search.fill(caption);
  await panel.getByRole('button', { name: 'Selecionar publicações', exact: true }).click();
  await panel.getByRole('button', { name: 'Selecionar resultados (2)', exact: true }).click();
  await panel.getByRole('button', { name: 'Arquivar selecionadas', exact: true }).click();
  const confirmation = panel.getByRole('dialog', { name: 'Arquivar publicações', exact: true });
  await confirmation.getByRole('button', { name: 'Cancelar', exact: true }).click();
  assert.equal(await db.publication.count({ where: { id: { in: [saved.id, second.id] }, archivedAt: null } }), 2);
  for (const width of [390, 1366]) {
    await panel.setViewportSize({ width, height: 844 });
    assert(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (evidence) await panel.screenshot({ path: join(evidence, `arquivamento-massa-${width}.png`), animations: 'disabled' });
  }
  await panel.getByRole('button', { name: 'Arquivar selecionadas', exact: true }).click();
  await confirmation.getByRole('button', { name: 'Arquivar 2 publicações', exact: true }).click();
  await confirmation.waitFor({ state: 'hidden' });
  assert.equal(await db.publication.count({ where: { id: { in: [saved.id, second.id] }, status: 'archived' } }), 2);
  assert.equal((await publicContext.request.get(new URL(signed, origin).href)).status(), 404);
  await panel.reload();
  await panel.getByRole('button', { name: /^Arquivadas/ }).click();
  await panel.getByRole('searchbox', { name: 'Buscar publicações' }).fill(caption);
  assert.equal(await panel.getByRole('button', { name: 'Restaurar', exact: true }).count(), 2);
  const beforeRestore = await db.publication.findMany({ where: { id: { in: [saved.id, second.id] } }, include: { creatives: true } });
  const oldTokens = beforeRestore.map(row => row.approvalToken);
  await panel.getByRole('button', { name: 'Selecionar publicações', exact: true }).click();
  await panel.getByRole('checkbox').first().check();
  assert.equal(await panel.getByRole('checkbox', { checked: true }).count(), 1);
  await panel.getByRole('button', { name: 'Selecionar resultados (2)', exact: true }).click();
  await panel.getByRole('button', { name: 'Restaurar selecionadas', exact: true }).click();
  const restoreConfirmation = panel.getByRole('dialog', { name: 'Restaurar publicações', exact: true });
  await restoreConfirmation.getByRole('button', { name: 'Cancelar', exact: true }).click();
  assert.equal(await db.publication.count({ where: { id: { in: [saved.id, second.id] }, status: 'archived' } }), 2);
  for (const width of [390, 1366]) {
    await panel.setViewportSize({ width, height: 844 });
    assert(await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (evidence) await panel.screenshot({ path: join(evidence, `restauracao-massa-${width}.png`), animations: 'disabled' });
  }
  await panel.getByRole('button', { name: 'Restaurar selecionadas', exact: true }).click();
  await restoreConfirmation.getByRole('button', { name: 'Restaurar 2 publicações', exact: true }).click();
  await restoreConfirmation.waitFor({ state: 'hidden' });
  const restoredRows = await db.publication.findMany({ where: { id: { in: [saved.id, second.id] } }, include: { creatives: true } });
  assert(restoredRows.every(row => row.status === 'pending_approval' && !row.archivedAt && !row.archivedBy && !oldTokens.includes(row.approvalToken)));
  assert.equal(new Set(restoredRows.map(row => row.approvalToken)).size, 2);
  for (const row of restoredRows) {
    const previous = beforeRestore.find(item => item.id === row.id);
    assert.deepEqual(row.creatives, previous.creatives);
    assert.equal(row.caption, previous.caption);
  }
  await panel.reload();
  await panel.getByRole('searchbox', { name: 'Buscar publicações' }).fill(caption);
  assert.equal(await panel.locator('article').count(), 2);
  await mediaResponse(agency, panelMedia);
  await approval.goto(origin + '/a#' + oldTokens[0]);
  await approval.getByRole('heading', { name: 'Publicação não encontrada', exact: true }).waitFor();
  assert.equal((await db.publication.findUniqueOrThrow({ where: { id: 'pub-private-b' } })).archivedAt, null);
  console.log('Fluxo de mídia, aprovação, seleção, cancelamento, arquivamento e restauração em massa, tokens, persistência e isolamento passaram no laboratório.');
} finally {
  await browser?.close();
  await db.$disconnect();
}
