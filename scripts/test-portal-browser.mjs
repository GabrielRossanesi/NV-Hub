import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { checkTenantFinance } from './check-tenant-finance.mjs';

const libraries = process.env.NVHUB_PORTAL_TEST_LIBS;
const origin = process.env.NVHUB_PORTAL_TEST_ORIGIN;
const executablePath = process.env.NVHUB_PORTAL_TEST_BROWSER;
if (!libraries || !executablePath || !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin ?? '')) throw new Error('Informe o executável do navegador, as bibliotecas de teste e a origem local do laboratório.');
const requireFromLab = createRequire(resolve(libraries, '..', 'package.json'));
const { chromium } = requireFromLab('playwright-core');
const browser = await chromium.launch({ executablePath, headless: true });
const password = 'Local-Portal-Synthetic-Only-2026';
const clientPath = '/portal/area/portal-access-a';

async function context(viewport = { width: 1440, height: 940 }, storageState) {
  const current = await browser.newContext({ viewport, storageState });
  await current.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
  return current;
}

async function login(page, email, path = '/portal/entrar') {
  await page.goto(`${origin}${path}`);
  await page.waitForLoadState('networkidle');
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  const [response] = await Promise.all([
    page.waitForResponse(`${origin}/api/auth/sign-in/email`),
    page.getByRole('button', { name: /^Entrar/ }).click(),
  ]);
  assert.equal(response.status(), 200, `Login do laboratório em ${path}`);
  await page.waitForURL(url => url.pathname !== path, { timeout: 60_000 });
}

async function checkPortal() {
  const customer = await context();
  const page = await customer.newPage();
  page.setDefaultTimeout(45_000);
  await login(page, 'portal-alfa@example.invalid', '/login');
  await page.waitForURL(`${origin}${clientPath}`);
  await page.getByRole('heading', { name: 'Visão geral' }).waitFor();
  const internalPaths = ['/login', '/inicio', '/dashboard', '/clientes', '/admin', '/admin/usuarios', '/empresas', '/perfil', '/seguranca'];
  for (const path of internalPaths) {
    await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL(`${origin}${clientPath}`, { timeout: 10_000 });
    await page.getByRole('heading', { name: 'Visão geral' }).waitFor();
  }
  console.log('Portal-only sessions reached their Portal from the platform login and protected internal pages.');
  assert.equal(await page.getByRole('link', { name: 'Meta Ads', exact: true }).count(), 0);
  await page.goto(`${origin}${clientPath}/meta`);
  await page.getByText('404', { exact: true }).waitFor();
  await page.goto(`${origin}${clientPath}/leads`);
  await page.getByRole('link', { name: 'Contato permitido' }).waitFor();
  assert.equal(await page.getByText('Contato privado Beta').count(), 0);
  assert.equal(await page.getByText('Contato privado Gama').count(), 0);
  for (const path of ['/portal/area/portal-access-b', '/portal/area/portal-access-c', `${clientPath}/leads/portal-lead-b`]) {
    await page.goto(`${origin}${path}`);
    await page.getByText('404', { exact: true }).waitFor();
  }
  await page.goto(`${origin}${clientPath}/leads/portal-lead-a`);
  await page.getByLabel('Etapa', { exact: true }).selectOption('working');
  await page.getByLabel('Consegui falar com o lead').check();
  await page.getByLabel('Nova observação').fill('Retorno sintético registrado no portal.');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await page.getByText('Retorno sintético registrado no portal.', { exact: false }).first().waitFor().catch(async error => {
    const feedback = (await page.locator('main [role="alert"]').allTextContents()).join(' ');
    throw new Error(feedback || error.message);
  });
  await page.goto(`${origin}${clientPath}/social/portal-post-a`);
  await page.getByRole('button', { name: 'Aprovar', exact: true }).click();
  await page.getByText('Aprovação registrada · Revisão 1', { exact: true }).waitFor();
  await page.goto(`${origin}${clientPath}/reports/resultados?service=leads`);
  await page.getByRole('heading', { name: 'Relatório de resultados' }).waitFor();
  await page.getByRole('heading', { name: 'Resultados comerciais' }).waitFor();
  const analytical = await customer.request.get(`${origin}/api/portal/portal-access-a/reports/resultados?service=leads`);
  assert.equal(analytical.status(), 200);
  assert((await analytical.text()).includes('Anterior'));
  assert.equal((await customer.request.get(`${origin}/api/portal/portal-access-a/reports/portal-report-view-a`)).status(), 200);
  assert.equal((await customer.request.get(`${origin}/api/portal/portal-access-b/reports/portal-report-view-a`)).status(), 404);
  assert.equal((await customer.request.get(`${origin}/api/portal/portal-access-a/reports/portal-report-view-b`)).status(), 404);
  console.log('Authenticated client: dashboard, module guard, tenant and client isolation, lead update, approval and report export passed.');

  const mobile = await context({ width: 390, height: 844 }, await customer.storageState());
  const phone = await mobile.newPage();
  await phone.goto(`${origin}${clientPath}`);
  await phone.getByRole('heading', { name: 'Visão geral' }).waitFor();
  for (const path of [clientPath, `${clientPath}/leads?view=kanban`, `${clientPath}/social`, `${clientPath}/leads/portal-lead-a`]) {
    await phone.goto(`${origin}${path}`);
    await phone.getByRole('main').waitFor();
    assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Overflow horizontal fora do componente em ${path}`);
  }
  console.log('Portal rendered at 1440 px and 390 px, including mobile Kanban and editorial calendar.');

  const agency = await context();
  const admin = await agency.newPage();
  admin.setDefaultTimeout(45_000);
  await login(admin, 'portal-agencia@example.invalid', '/login');
  await admin.goto(`${origin}/trafego/atendimento/portal-lead-a`);
  await admin.getByText('Retorno sintético registrado no portal.', { exact: false }).waitFor();
  await admin.goto(`${origin}/clientes/portal-client-a`);
  await admin.getByRole('button', { name: 'Gerenciar acesso' }).click();
  await admin.getByText('Usuários e convites', { exact: true }).waitFor();
  const invite = admin.locator('form').filter({ has: admin.getByLabel('E-mail do novo usuário') });
  await invite.getByLabel('E-mail do novo usuário').fill('portal-novo@example.invalid');
  await invite.getByLabel('Leads', { exact: true }).check();
  await invite.getByRole('button', { name: 'Convidar usuário' }).click();
  const link = await admin.getByLabel('Link do convite').inputValue();
  assert(link.startsWith(`${origin}/portal/convite#`));
  const invited = await context();
  const invitePage = await invited.newPage();
  await invitePage.goto(link);
  await invitePage.getByLabel('Nome completo').fill('Pessoa Convidada QA');
  await invitePage.getByLabel('Nova senha', { exact: true }).fill(password);
  await invitePage.getByLabel('Confirme a senha').fill(password);
  await invitePage.getByRole('button', { name: 'Criar conta' }).click();
  await invitePage.getByText('Convite aceito.', { exact: true }).waitFor();
  await login(invitePage, 'portal-novo@example.invalid');
  await invitePage.getByRole('link', { name: 'Leads', exact: true }).waitFor();
  assert.equal(await invitePage.getByRole('link', { name: 'Social Media', exact: true }).count(), 0);
  await admin.locator('summary').filter({ hasText: 'portal-alfa@example.invalid' }).click();
  await admin.getByRole('link', { name: 'Prévia com estas permissões' }).click();
  await admin.getByText('Prévia para a equipe · somente leitura').waitFor();
  await admin.goto(`${origin}/clientes/portal-client-a`);
  await admin.getByRole('button', { name: 'Gerenciar acesso' }).click();
  const accessMenu = admin.locator('summary').filter({ hasText: 'portal-alfa@example.invalid' });
  await accessMenu.click();
  await admin.getByRole('button', { name: 'Revogar acesso', exact: true }).click();
  await admin.getByText('portal-alfa@example.invalid', { exact: false }).filter({ hasText: 'Revogado' }).waitFor();
  await page.goto(`${origin}${clientPath}/leads`);
  await page.getByText('404', { exact: true }).waitFor();
  assert.equal((await customer.request.get(`${origin}/api/portal/portal-access-a/reports/portal-report-view-a`)).status(), 404);
  console.log('Agency CRM persistence, invite acceptance, read-only preview and revocation applied to an existing client session and export verified.');
}

try {
  if (process.argv.includes('--integrity')) {
    const { checkIntegrity } = await import('./check-integrity.mjs');
    const pages = [];
    for (let index = 0; index < 2; index++) {
      const page = await (await context()).newPage();
      await login(page, 'portal-agencia@example.invalid', '/login');
      pages.push(page);
    }
    await checkIntegrity({ origin, pages });
  } else if (process.argv.includes('--finance')) {
    const owner = await (await context()).newPage();
    await login(owner, 'portal-agencia@example.invalid', '/login');
    await checkTenantFinance({ origin, context, login, owner });
  } else {
    await checkPortal();
  }
} finally {
  await browser.close();
}
