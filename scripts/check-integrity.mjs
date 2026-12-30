import assert from 'node:assert/strict';

// Requires a fresh test-portal-database --serve --integrity fixture, two separate
// authenticated contexts and the local-only route filter from test-portal-browser.
export async function checkIntegrity({ origin, pages: [a, b], taskId = 'integrity-task',
  title = 'Tarefa de integridade', first = 'Agência Sintética', second = 'Outra Agência Sintética' }) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(a.context(), b.context());
  const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  const visit = async (page, path) => {
    await page.goto(origin + path);
    await page.waitForLoadState('networkidle');
  };
  for (const page of [a, b]) {
    await visit(page, '/tarefas?tarefa=' + taskId);
    await button(page, 'Editar Tarefa').click();
  }
  const local = b.locator('textarea:visible').last();
  await a.locator('input[value="' + title + '"]').fill('Alteração da primeira sessão');
  await local.fill('Descrição da segunda sessão');
  await button(a, 'Salvar Alterações').click();
  await button(a, 'Editar Tarefa').waitFor();
  await button(b, 'Salvar Alterações').click();
  await b.getByText(/Esta tarefa foi atualizada/).first().waitFor();
  assert.equal(await local.inputValue(), 'Descrição da segunda sessão');
  await button(b, 'Ver versão atual').click();
  await b.getByText(/Versão atual · Alteração da primeira sessão/).waitFor();
  await button(b, 'Reaplicar minhas alterações').click();
  await button(b, 'Salvar Alterações').click();
  await button(b, 'Editar Tarefa').waitFor();
  await visit(a, '/tarefas?tarefa=' + taskId);
  const detail = a.getByRole('dialog');
  await detail.getByText('Alteração da primeira sessão', { exact: true }).first().waitFor();
  await detail.getByText('Descrição da segunda sessão', { exact: true }).first().waitFor();

  const tab = await a.context().newPage();
  async function switchCompany(name) {
    await visit(tab, '/tarefas');
    await button(tab, /Alternar workspace/).click();
    await tab.getByText(name, { exact: true }).first().click();
    await button(tab, new RegExp('Alternar workspace.*' + name)).waitFor();
    await tab.waitForLoadState('networkidle');
  }
  await visit(a, '/tarefas');
  await button(a, 'Nova tarefa').click();
  const field = a.getByPlaceholder(/Agendar posts/);
  await field.fill('Apenas na empresa de origem');
  await switchCompany(second);
  await button(a, 'Gravar tarefa').click();
  await a.getByRole('dialog').getByText(/A empresa ativa foi alterada/).waitFor();
  assert.equal(await field.inputValue(), 'Apenas na empresa de origem');
  await switchCompany(first);
  await button(a, 'Gravar tarefa').press('Enter');
  await a.getByRole('dialog').waitFor({ state: 'hidden' });
  await tab.close();
}
