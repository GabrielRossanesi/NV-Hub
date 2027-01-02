// Run only in an isolated build with no .env. Both servers and every fixture are ephemeral.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';

import { PrismaClient } from '@prisma/client';

const { chromium } = createRequire(resolve(process.env.NVHUB_BROWSER_LIBS, '../package.json'))('playwright-core');
const root = resolve(process.argv[2]);
assert(!(await readdir(root)).some((n) => n.startsWith('.env') && n !== '.env.example'));
const out = resolve(process.argv[3]);
await mkdir(out, { recursive: true });
const locator = resolve(await mkdtemp(resolve(tmpdir(), 'nvhub-qa-')), 'lab');
const origin = 'http://127.0.0.1:3218';
const env = {
  SystemRoot: process.env.SystemRoot,
  PATH: process.env.PATH,
  TEMP: tmpdir(),
  TMP: tmpdir(),
  USERPROFILE: process.env.USERPROFILE,
  NEXT_PUBLIC_DATA_MODE: 'database',
  BETTER_AUTH_URL: origin,
  NEXT_PUBLIC_APP_URL: origin,
  BETTER_AUTH_SECRET: randomUUID() + randomUUID(),
  NEXT_TELEMETRY_DISABLED: '1',
  CHECKPOINT_DISABLE: '1',
};
const db = spawn(process.execPath, ['scripts/test-portal-database.mjs', '--serve', '--integrity'], {
  env: { ...env, NVHUB_PORTAL_TEST_LIBS: process.env.NVHUB_PORTAL_TEST_LIBS, NVHUB_PORTAL_TEST_LOCATOR: locator },
  stdio: 'inherit',
});
let server, prisma, browser;
try {
  let url;
  for (let i = 0; i < 100 && !url; i++) {
    await wait(250);
    url = await readFile(locator, 'utf8').catch(() => '');
  }
  assert.match(url, /^postgresql:\/\/postgres:synthetic@127\.0\.0\.1:\d+\/postgres\?/);
  await unlink(locator);
  prisma = new PrismaClient({ datasourceUrl: url });

  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  await prisma.organization.update({ where: { id: 'portal-org-a' }, data: { name: 'Estúdio Horizonte' } });
  await prisma.task.create({
    data: { organizationId: 'portal-org-a', title: 'Finalizar roteiro', dueDate: new Date(day) },
  });
  await prisma.publication.update({
    where: { id: 'portal-post-a' },
    data: { caption: 'Verão no litoral', scheduledDate: day },
  });
  await prisma.$disconnect();
  server = spawn(
    process.execPath,
    [
      '-e',
      `
    const {fixture}=require('./scripts/etapa1/google-fixture.mjs');
    const {fetch,state}=fixture();
    const day='${day}';
    const event={id:'review',summary:'Revisão da campanha',start:{dateTime:day+'T13:00:00Z',timeZone:'America/Sao_Paulo'},end:{dateTime:day+'T14:00:00Z'},etag:'v1',organizer:{self:true}};
    state.store.set('alpha|personal|review',event);
    state.store.set('alpha|team|planning',{...event,id:'planning',summary:'Reunião de pauta',organizer:{self:false},
      start:{dateTime:day+'T18:00:00Z',timeZone:'America/Sao_Paulo'},end:{dateTime:day+'T18:30:00Z'}});
    globalThis.fetch=fetch;
    globalThis.prisma = new (require('@prisma/client').PrismaClient)();
    const app = require('next')({dev:false, hostname:'127.0.0.1',port:3218});
    app.prepare().then(()=>require('node:http').createServer(app.getRequestHandler()).listen(3218,'127.0.0.1'));
  `,
    ],
    {
      cwd: root,
      env: { ...env, NODE_ENV: 'production', DATABASE_URL: url, DIRECT_URL: url },
      stdio: 'inherit',
    },
  );
  for (let i = 0; i < 80 && server.exitCode === null; i++) {
    if (await fetch(origin + '/login', { redirect: 'manual' }).catch(() => null)) break;
    await wait(350);
  }
  assert.equal(server.exitCode, null);
  browser = await chromium.launch({
    executablePath: process.env.NVHUB_BROWSER,
    args: ['--disable-background-networking'],
  });
  const page = await browser.newPage({
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    serviceWorkers: 'block',
  });
  page.setDefaultTimeout(9000);

  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.hostname === 'accounts.google.com')
      return route.fulfill({
        status: 302,
        headers: { location: origin + '/api/calendar/callback?code=test&state=' + url.searchParams.get('state') },
      });
    return route.abort();
  });
  page.on('pageerror', (e) => console.error('browser', e.name, e.message.slice(0, 100)));
  async function capture(name) {
    await page.waitForLoadState('networkidle');
    for (const theme of ['light', 'dark']) {
      await page.evaluate((t) => {
        localStorage.setItem('hub-theme', t);
        document.documentElement.classList.toggle('dark', t === 'dark');
      }, theme);
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: width === 320 ? 720 : width === 390 ? 844 : 1024 });
        await wait(160);
        const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert(extra <= 0, name + ' overflow ' + width + ' ' + extra);
        if ([390, 1440].includes(width))
          await page.screenshot({
            path: resolve(out, name + '-' + theme + '-' + width + '.png'),
            animations: 'disabled',
            fullPage: name !== 'compromisso',
          });
      }
    }
    console.log('OK', name);
  }
  async function login(email, path) {
    await page.goto(origin + path);
    await page.waitForLoadState('networkidle');
    await page.getByLabel('E-mail', { exact: true }).fill(email + '@example.invalid');
    await page.getByLabel('Senha', { exact: true }).fill('Local-Portal-Synthetic-Only-2026');
    await page.getByRole('button', { name: /^Entrar/ }).click();
    await page.waitForURL((url) => url.pathname !== path);
    await page.waitForLoadState('networkidle');
  }

  const button = (name) => page.getByRole('button', { name, exact: true });
  await login('portal-agencia', '/login');
  await page.goto(origin + '/perfil#integracoes');
  await button('Conectar conta Google').click();
  await page.getByLabel('Ver Pessoal').check();
  await page.getByLabel('Ver Equipe').check();
  await page.getByLabel('Editar Pessoal').check();
  await button('Salvar preferências').click();
  await page.getByText('Agenda atualizada.', { exact: true }).waitFor();
  await capture('integracoes');
  await page.goto(origin + '/tarefas');
  await button('Novo compromisso').waitFor();
  await page.getByText('Revisão da campanha', { exact: true }).last().waitFor();
  await capture('planner');
  for (const period of ['Mês', 'Dia', 'Semana']) {
    await button(period).first().click();
    await page.getByText('Revisão da campanha', { exact: true }).last().waitFor();
  }
  await button('Agenda').first().click();
  await button('Filtros').first().click();
  await page.getByLabel('Agenda Google', { exact: true }).selectOption('personal');
  await page.getByText('Reunião de pauta', { exact: true }).first().waitFor({ state: 'hidden' });
  await button('Novo compromisso').click();
  await page.getByLabel('Título', { exact: true }).fill('Planejamento editorial');
  await page.getByLabel('Descrição', { exact: true }).fill('Definir os temas da próxima semana.');
  await capture('compromisso');
  await button('Salvar compromisso').click();
  await page.getByText('Planejamento editorial', { exact: true }).last().click();
  await button('Cancelar compromisso').waitFor();
  await page.keyboard.press('Escape');
  await button('Cancelar compromisso').waitFor({ state: 'hidden' });
  console.log('OK dia, semana, mês, filtro, criar, consultar e fechar por teclado');
} finally {
  await browser?.close();
  server?.kill();
  await prisma?.$disconnect();
  db.kill();
}
