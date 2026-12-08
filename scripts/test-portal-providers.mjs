import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createCipheriv, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { verifyPassword } from 'better-auth/crypto';

const origin = process.env.NVHUB_PORTAL_TEST_ORIGIN;
const libraries = process.env.NVHUB_PORTAL_TEST_LIBS;
const executablePath = process.env.NVHUB_PORTAL_TEST_BROWSER;
const locator = process.env.NVHUB_PORTAL_TEST_LOCATOR;
const capture = process.env.NVHUB_PORTAL_LAB_CAPTURE;
const encryptionKey = process.env.NVHUB_INTEGRATIONS_KEY;
const cronSecret = process.env.CRON_SECRET;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin ?? '') && libraries && executablePath && locator && capture &&
  encryptionKey === '41'.repeat(32) && cronSecret === 'portal-lab-cron-only', 'Use a configuração sintética do laboratório.');
const datasourceUrl = await readFile(locator, 'utf8');
assert(/^postgresql:\/\/postgres:synthetic@127\.0\.0\.1:\d+\/postgres\?/.test(datasourceUrl), 'Apenas o PGlite descartável é permitido.');
const db = new PrismaClient({ datasourceUrl });
const requireFromLab = createRequire(resolve(libraries, '..', 'package.json'));
const { chromium, request } = requireFromLab('playwright-core');
const originalPassword = 'Local-Portal-Synthetic-Only-2026';
const newPassword = 'Nvhub-qa1234';
const area = '/portal/area/portal-access-a';
const orgId = 'portal-org-a';
const clientId = 'portal-client-a';
let browser, api;

async function mailbox() {
  const raw = await readFile(capture, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
  return raw.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
}

function credentials(account) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(encryptionKey, 'hex'), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([orgId, clientId, account.provider, account.accountId])));
  const payload = Buffer.concat([cipher.update(JSON.stringify(account.credentials), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), payload.toString('base64')].join('.');
}

async function pageFor() {
  const context = await browser.newContext();
  await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  return page;
}

async function login(page, email, password, path = '/portal/entrar') {
  await page.goto(`${origin}${path}`);
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: /^Entrar/ }).click();
  await page.waitForURL(url => url.pathname !== path);
}

try {
  assert.equal(await db.organization.count(), 2);
  assert.equal(await db.adConnection.count(), 0);
  const services = ['meta', 'google'].map(provider => ({ id: `portal-lab-${provider}`, organizationId: orgId, name: provider, nameKey: provider }));
  await db.companyService.createMany({ data: services });
  await db.clientService.createMany({ data: services.map(service => ({ organizationId: orgId, clientId, portalModule: service.name, serviceId: service.id })) });
  await db.clientPortalAccess.update({ where: { id: 'portal-access-a' }, data: { permissions: { push: 'google' } } });

  const google = { clientId: 'portal-lab-google-client', clientSecret: 'portal-lab-google-secret', refreshToken: 'portal-lab-google-refresh' };
  const accounts = [
    { id: 'portal-lab-meta', provider: 'meta', accountId: '1000000001', accountName: 'Conta Meta Sintética', credentials: { accessToken: 'portal-lab-meta-token' } },
    { id: 'portal-lab-google', provider: 'google', accountId: '2000000001', accountName: 'Conta Google Sintética', credentials: google },
    { id: 'portal-lab-google-limited', provider: 'google', accountId: '2000000002', accountName: 'Conta Google Limitada', credentials: google },
  ];
  await db.adConnection.createMany({ data: accounts.map(account => ({ ...account, organizationId: orgId, clientId, timezone: 'UTC', currency: 'BRL', credentials: credentials(account) })) });

  api = await request.newContext({ baseURL: origin });
  const cronPath = '/api/cron/portal-ads';
  assert.equal((await api.get(cronPath)).status(), 401);
  const headers = { Authorization: `Bearer ${cronSecret}` };
  const sync = await api.get(cronPath, { headers });
  assert.equal(sync.status(), 503);
  assert.deepEqual(await sync.json(), { synced: 2, failed: 1 });
  const snapshots = await db.adPortalSnapshot.findMany({ orderBy: { connectionId: 'asc' } });
  assert.deepEqual(snapshots.map(row => row.connectionId), ['portal-lab-google', 'portal-lab-meta']);
  assert.equal(snapshots[0].campaigns.breakdowns.keywords[0].label, 'palavra de teste');
  assert.equal(snapshots[1].accountReach, 80n);
  assert.equal(snapshots[1].campaigns.breakdowns.ads[0].creative, 'Criativo Sintético');
  const throttled = await db.adConnection.findUnique({ where: { id: 'portal-lab-google-limited' } });
  assert.equal(throttled.portalSyncFailures, 1);
  assert(throttled.portalSyncAfter > new Date());
  const immediate = await api.get(cronPath, { headers });
  assert.deepEqual(await immediate.json(), { synced: 0, failed: 0 });
  console.log('Cron: Meta e Google gravaram o histórico com respostas simuladas; HTTP 429 acionou a espera e não gerou dados.');

  browser = await chromium.launch({ executablePath, headless: true });
  const agency = await pageFor();
  await login(agency, 'portal-agencia@example.invalid', originalPassword, '/login');
  await agency.goto(`${origin}/clientes/${clientId}`);
  await agency.getByRole('button', { name: 'Gerenciar acesso' }).click();
  const invite = agency.locator('form').filter({ has: agency.getByLabel('E-mail do novo usuário') });
  await invite.getByLabel('E-mail do novo usuário').fill('portal-convite-lab@example.invalid');
  await invite.getByLabel('Leads', { exact: true }).check();
  await invite.getByLabel('Enviar por e-mail').uncheck();
  await invite.getByRole('button', { name: 'Convidar usuário' }).click();
  const path = await agency.getByLabel('Link do convite').inputValue();
  assert(path.startsWith(`${origin}/portal/convite#`));
  assert.deepEqual(await mailbox(), []);

  // Exercise message composition and the failed-delivery fallback. The local
  // transport captures only the path and deliberately rejects every invitation.
  await agency.locator('summary').filter({ hasText: 'portal-convite-lab@example.invalid' }).click();
  await agency.getByRole('button', { name: 'Reenviar e-mail', exact: true }).click();
  await agency.getByText('O e-mail falhou. Copie o link ou reenvie o convite.').waitFor();
  assert.deepEqual(await mailbox(), [{ kind: 'invite-blocked', path: '/portal/convite' }]);
  const renewed = await agency.getByLabel('Link do convite').inputValue();
  assert(renewed !== path);
  const invitee = await pageFor();
  await invitee.goto(renewed);
  await invitee.getByLabel('Nome completo').fill('Convidado Sintético');
  await invitee.getByLabel('Nova senha', { exact: true }).fill(newPassword);
  await invitee.getByLabel('Confirme a senha', { exact: true }).fill(newPassword);
  await invitee.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await invitee.getByText('Convite aceito.', { exact: true }).waitFor();
  console.log('Convite: link criado sem entrega, composição recusada no receptor local, renovação e aceite confirmados.');

  const existing = await pageFor();
  await login(existing, 'portal-alfa@example.invalid', originalPassword);
  await existing.waitForURL(`${origin}${area}`);
  const date = snapshots[0].day.toISOString().slice(0, 10);
  const period = `period=custom&from=${date}&to=${date}`;
  await existing.goto(`${origin}${area}/meta?${period}`);
  await existing.getByText('Campanha Meta Sintética', { exact: true }).waitFor();
  await existing.goto(`${origin}${area}/google?${period}&detail=keywords&account=portal-lab-google`);
  await existing.getByText('palavra de teste', { exact: true }).waitFor();

  const recovery = await pageFor();
  const requestScreen = async email => {
    await recovery.goto(`${origin}/portal/recuperar`);
    await recovery.getByLabel('E-mail', { exact: true }).fill(email);
    await recovery.getByRole('button', { name: 'Enviar link', exact: true }).click();
    await recovery.getByText('Se houver uma conta do portal com esse e-mail, você receberá o link.').waitFor();
  };
  await requestScreen('portal-agencia@example.invalid');
  await requestScreen('nao-existe@example.invalid');
  assert.equal((await mailbox()).length, 1);
  await requestScreen('portal-alfa@example.invalid');
  const messages = await mailbox();
  assert.deepEqual(messages.map(message => message.kind), ['invite-blocked', 'recovery']);
  const resetLinkFrom = message => {
    const link = message.text.match(/http:\/\/127\.0\.0\.1:\d+\/portal\/redefinir#[a-z0-9_-]{20,80}/i)?.[0];
    assert(link && new URL(link).origin === origin);
    return link;
  };
  const expiredLink = resetLinkFrom(messages[1]);
  assert(messages[1].text.includes('30 minutos'));
  const verifier = await db.verification.findFirst({ where: { value: 'portal-user-a' } });
  assert(verifier && verifier.expiresAt > new Date() && verifier.expiresAt.getTime() - Date.now() <= 30 * 60_000);
  await db.verification.update({ where: { id: verifier.id }, data: { expiresAt: new Date(Date.now() - 1_000) } });
  const expectInvalidLink = async () => {
    await recovery.getByRole('alert').filter({ hasText: 'Este link é inválido ou expirou.' }).waitFor();
    assert.equal(await recovery.getByLabel('Nova senha', { exact: true }).count(), 0);
    assert.equal(await recovery.getByRole('link', { name: 'Solicitar novo link', exact: true }).getAttribute('href'), '/portal/recuperar');
  };
  await recovery.goto(`${origin}/portal/redefinir`);
  await expectInvalidLink();
  await recovery.goto(expiredLink);
  await expectInvalidLink();

  await requestScreen('portal-alfa@example.invalid');
  const renewedMessages = await mailbox();
  assert.deepEqual(renewedMessages.map(message => message.kind), ['invite-blocked', 'recovery', 'recovery']);
  const resetLink = resetLinkFrom(renewedMessages[2]);
  await recovery.goto(resetLink);
  const newPasswordField = recovery.getByLabel('Nova senha', { exact: true });
  await recovery.getByText('Mínimo de 12 caracteres.', { exact: true }).waitFor();
  await recovery.getByRole('button', { name: 'Mostrar nova senha' }).click();
  assert.equal(await newPasswordField.getAttribute('type'), 'text');
  await recovery.getByRole('button', { name: 'Ocultar nova senha' }).click();
  assert.equal(await newPasswordField.getAttribute('type'), 'password');
  await newPasswordField.fill(newPassword.slice(1));
  assert.equal(await newPasswordField.evaluate(field => field.validity.tooShort), true);
  const fillReset = async () => {
    await recovery.goto(resetLink);
    await recovery.getByLabel('Nova senha', { exact: true }).fill(newPassword);
    await recovery.getByLabel('Confirme a senha', { exact: true }).fill(newPassword);
    await recovery.getByRole('button', { name: 'Salvar senha', exact: true }).click();
  };
  await fillReset();
  const resetOutcome = recovery.getByText('Senha redefinida.', { exact: true }).or(recovery.locator('main [role="alert"]'));
  await resetOutcome.waitFor();
  assert.equal(await resetOutcome.textContent(), 'Senha redefinida.');
  assert.equal(await db.session.count({ where: { userId: 'portal-user-a' } }), 0);
  const updated = await db.account.findFirstOrThrow({ where: { userId: 'portal-user-a', providerId: 'credential' } });
  assert.equal(await verifyPassword({ hash: updated.password, password: originalPassword }), false);
  assert.equal(await verifyPassword({ hash: updated.password, password: newPassword }), true);
  await recovery.goto(resetLink);
  await expectInvalidLink();
  await login(recovery, 'portal-alfa@example.invalid', newPassword);
  await recovery.waitForURL(`${origin}${area}`);
  console.log('Recuperação: link ausente, expirado e usado mostram o aviso antes do formulário; novo link, redefinição e login confirmados.');
} finally {
  await browser?.close();
  await api?.dispose();
  await db.$disconnect();
}
