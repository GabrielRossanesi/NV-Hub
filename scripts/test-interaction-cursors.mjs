import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const origin = process.env.NVHUB_CURSOR_TEST_ORIGIN;
assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/, 'Informe a origem local do NV Hub em modo sandbox.');

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.NVHUB_CURSOR_TEST_PLAYWRIGHT || 'playwright-core');
const browser = await chromium.launch({ executablePath: process.env.NVHUB_CURSOR_TEST_BROWSER, headless: true });

async function checkCursor(locator, expected) {
  await locator.waitFor({ state: 'visible' });
  const actual = await locator.evaluate(element => getComputedStyle(element).cursor);
  assert.equal(actual, expected, `${locator}`);
}

try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await desktop.route('**/*', route => {
    const request = route.request();
    return request.method() === 'GET' && request.url().startsWith(`${origin}/`) ? route.continue() : route.abort();
  });
  const page = await desktop.newPage();

  await page.goto(`${origin}/login`);
  await page.waitForLoadState('networkidle');
  const email = page.getByRole('textbox', { name: 'E-mail' });
  const password = page.locator('input[type="password"]');
  const submit = page.getByRole('button', { name: 'Entrar', exact: true });
  await checkCursor(page.getByRole('heading', { level: 1 }), 'default');
  await checkCursor(email, 'text');
  await checkCursor(password, 'text');
  await checkCursor(page.getByRole('button', { name: 'Mostrar senha' }), 'pointer');
  await checkCursor(submit, 'pointer');
  await email.fill('cursores@example.invalid');
  await password.fill('Credencial apenas para sandbox');
  await submit.click();
  const submitting = page.locator('button[type="submit"][aria-busy="true"]');
  await checkCursor(submitting, 'progress');
  assert.equal(await submitting.isDisabled(), true);
  await checkCursor(email, 'not-allowed');
  await page.waitForURL(`${origin}/dashboard`);
  console.log('Login sandbox: campos, estado pendente e navegação concluída.');

  const account = page.locator('header.nv-topbar').getByRole('button', { name: /^Abrir menu da conta/ });
  await checkCursor(account, 'pointer');
  await account.press('ArrowDown');
  const accountMenu = page.getByRole('menu', { name: 'Menu da conta' });
  await checkCursor(accountMenu.getByRole('menuitem', { name: 'Minha conta' }), 'pointer');
  await page.keyboard.press('Escape');
  await accountMenu.waitFor({ state: 'hidden' });

  const tasksLink = page.locator('a[href="/tarefas"]').filter({ visible: true }).first();
  await checkCursor(tasksLink, 'pointer');
  await tasksLink.click();
  await page.waitForURL(`${origin}/tarefas`);
  await page.getByRole('button', { name: 'Lista de tarefas', exact: true }).click();
  await page.getByRole('button', { name: 'Calendário', exact: true }).click();
  const calendarDay = page.getByRole('button', { name: /^Ver tarefas de / }).first();
  await checkCursor(calendarDay, 'pointer');
  await calendarDay.focus();
  await calendarDay.press('Enter');
  const dayDialog = page.getByRole('dialog', { name: /^Tarefas:/ });
  await dayDialog.waitFor();
  await checkCursor(dayDialog.getByRole('button', { name: 'Fechar janela' }), 'pointer');
  await page.keyboard.press('Escape');
  await dayDialog.waitFor({ state: 'hidden' });
  assert.equal(await calendarDay.evaluate(element => element === document.activeElement), true);
  console.log('Calendário: abertura por teclado e retorno de foco após fechar o modal.');

  await page.goto(`${origin}/publicacoes`);
  await page.getByRole('button', { name: /Nova publicação/i }).click();
  const publication = page.getByRole('dialog');
  const drop = publication.locator('.pub-drop');
  await checkCursor(drop, 'pointer');
  const transfer = await page.evaluateHandle(() => new DataTransfer());
  await drop.dispatchEvent('dragover', { dataTransfer: transfer });
  await publication.locator('.pub-drop[data-dragging="true"]').waitFor();
  await checkCursor(drop, 'grabbing');
  await drop.dispatchEvent('drop', { dataTransfer: transfer });
  await publication.locator('.pub-drop[data-dragging="false"]').waitFor();
  await checkCursor(drop, 'pointer');
  await publication.getByRole('button', { name: 'URL externa', exact: true }).click();
  await checkCursor(publication.getByRole('button', { name: 'Adicionar URL', exact: true }), 'not-allowed');
  console.log('Publicações: arraste, retorno do cursor e ação desabilitada.');

  await page.goto(`${origin}/portal/entrar`);
  await checkCursor(page.getByRole('heading', { level: 1 }), 'default');
  await checkCursor(page.getByRole('button', { name: /^Entrar/ }), 'pointer');
  await page.evaluate(() => {
    const fixture = document.createElement('section');
    fixture.id = 'cursor-fixture';
    fixture.innerHTML = `<a href="#cursor-fixture">Link</a>
      <span role="switch" aria-checked="false">Switch</span>
      <span role="tab" aria-disabled="true" class="cursor-pointer">Aba desabilitada</span>
      <details><summary>Detalhes</summary>Conteúdo</details>
      <select aria-label="Filtro"><option>Todos</option></select>
      <textarea aria-label="Observações"></textarea>
      <div contenteditable="true">Editável</div>
      <span draggable="true">Arrastável</span>
      <table><tbody><tr><td>Linha informativa</td></tr>
        <tr data-interactive="true"><td>Linha com ação</td></tr></tbody></table>
      <button type="button" class="bg-surface hover:bg-danger">Ação habilitada</button>
      <fieldset disabled>
        <label><input type="checkbox"> Inativo</label>
        <button type="button" class="cursor-pointer bg-surface hover:bg-danger"><span>Ação bloqueada</span></button>
      </fieldset>`;
    fixture.dataset.activations = '0';
    fixture.querySelector('fieldset button').addEventListener('click', () => {
      fixture.dataset.activations = '1';
    });
    document.body.append(fixture);
  });

  const fixture = page.locator('#cursor-fixture');
  await checkCursor(fixture.getByRole('link'), 'pointer');
  await checkCursor(fixture.getByRole('switch'), 'pointer');
  await checkCursor(fixture.getByRole('tab'), 'not-allowed');
  await checkCursor(fixture.locator('summary'), 'pointer');
  await checkCursor(fixture.getByRole('combobox'), 'pointer');
  await checkCursor(fixture.getByRole('textbox'), 'text');
  await checkCursor(fixture.locator('[contenteditable]'), 'text');
  const draggable = fixture.getByText('Arrastável');
  await checkCursor(draggable, 'grab');
  await draggable.hover();
  await page.mouse.down();
  await checkCursor(draggable, 'grabbing');
  await page.mouse.up();
  await checkCursor(draggable, 'grab');
  await checkCursor(fixture.getByText('Linha informativa'), 'default');
  await checkCursor(fixture.getByText('Linha com ação'), 'pointer');
  await checkCursor(fixture.locator('label'), 'not-allowed');
  await checkCursor(fixture.getByRole('checkbox'), 'not-allowed');

  const background = locator => locator.evaluate(element => getComputedStyle(element).backgroundColor);
  const enabled = fixture.getByRole('button', { name: 'Ação habilitada' });
  const enabledBackground = await background(enabled);
  await enabled.hover();
  assert.notEqual(await background(enabled), enabledBackground);
  const blocked = fixture.getByRole('button', { name: 'Ação bloqueada' });
  const blockedBackground = await background(blocked);
  const innerLabel = blocked.getByText('Ação bloqueada');
  await innerLabel.hover();
  await checkCursor(innerLabel, 'not-allowed');
  assert.equal(await background(blocked), blockedBackground);
  await innerLabel.click({ force: true });
  assert.equal(await fixture.getAttribute('data-activations'), '0');
  console.log('Portal e estilos globais: cursores computados, hover, precedência e bloqueio real de clique.');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${origin}/dashboard`);
  await page.waitForLoadState('networkidle');
  const mobileMenu = page.getByRole('button', { name: 'Abrir menu principal' });
  await checkCursor(mobileMenu, 'pointer');
  await mobileMenu.click();
  const nav = page.getByRole('navigation', { name: 'Módulos' });
  const clients = nav.getByRole('link', { name: 'Clientes', exact: true });
  await checkCursor(clients, 'pointer');
  await clients.click();
  await page.waitForURL(`${origin}/clientes`);
  await checkCursor(page.getByRole('heading', { name: 'Clientes', exact: true, level: 1 }), 'default');
  assert.equal(await mobileMenu.getAttribute('aria-expanded'), 'false');
  console.log('Mobile: abertura do menu, navegação e fechamento ao selecionar o módulo.');
} finally {
  await browser.close();
}
