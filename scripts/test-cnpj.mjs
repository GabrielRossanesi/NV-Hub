import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function load(file, imports = {}, globals = {}) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const testModule = { exports: {} };
  vm.runInNewContext(code, { module: testModule, exports: testModule.exports, require: name => {
    if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
    return imports[name];
  }, Buffer, Response, AbortSignal, ...globals }, { filename: file });
  return testModule.exports;
}
const cnpj = load('lib/cnpj.ts');
let passed = 0;
async function test(name, run) { await run(); passed++; console.log(`OK ${name}`); }
await test('normaliza pontuação e valida CNPJ numérico e exemplo alfanumérico da Receita', () => {
  assert.equal(cnpj.normalizeCnpj(' 06.990.590/0001-23 '), '06990590000123');
  assert.equal(cnpj.isValidCnpj('06.990.590/0001-23'), true);
  assert.equal(cnpj.isValidCnpj('12.ABC.345/01DE-35'), true);
  assert.equal(cnpj.isValidCnpj('12.abc.345/01de-35'), true);
});
await test('recusa CPF, checksum inválido, repetições e caracteres de caminho', () => {
  for (const input of ['', '123.456.789-09', '06.990.590/0001-24', '00000000000000', '11111111111111', '../06990590000123?secret=1', '06!990590000123']) assert.equal(cnpj.isValidCnpj(input), false);
});

const fixture = { razao_social: 'EMPRESA DE TESTE LTDA', socios: [{ nome: 'Não retornar', cpf: 'Não retornar' }], estabelecimento: {
  cnpj: '06990590000123', nome_fantasia: 'Teste', situacao_cadastral: 'Ativa', email: 'CONTATO@EXAMPLE.INVALID',
  ddd1: '11', telefone1: '999999999', tipo_logradouro: 'Rua', logradouro: 'de Teste', numero: '10', complemento: null,
  bairro: 'Centro', cidade: { nome: 'São Paulo' }, estado: { sigla: 'SP' }, cep: '01001000',
} };
let requests = [];
let fetchImpl = async () => Response.json(fixture);
const provider = load('lib/cnpj-lookup.ts', { './cnpj': cnpj }, { fetch: async (url, init) => { requests.push({ url, init }); return fetchImpl(url, init); } });
await test('mapeia apenas dados empresariais e formata endereço sem dados societários', () => {
  const result = provider.parseCnpjCompany(fixture, '06990590000123');
  assert.equal(result.companyName, 'EMPRESA DE TESTE LTDA');
  assert.equal(result.email, 'contato@example.invalid');
  assert.equal(result.phone, '11999999999');
  assert.equal(result.address, 'Rua de Teste, 10, Centro, São Paulo - SP, CEP 01001-000');
  assert.equal(JSON.stringify(result).includes('Não retornar'), false);
});
await test('campos opcionais ausentes não inventam contatos ou endereço', () => {
  const result = provider.parseCnpjCompany({ razao_social: 'TESTE', estabelecimento: { cnpj: '06990590000123' } }, '06990590000123');
  for (const field of ['email', 'phone', 'address', 'tradeName', 'registrationStatus']) assert.equal(result[field], '');
  const invalidContacts = provider.parseCnpjCompany({ ...fixture, estabelecimento: { ...fixture.estabelecimento, email: 'não é email', telefone1: '1' } }, '06990590000123');
  assert.equal(invalidContacts.email, ''); assert.equal(invalidContacts.phone, '');
});
await test('resposta com outro documento, schema inesperado ou razão social ausente é recusada', () => {
  for (const value of [[], null, { ...fixture, razao_social: null }, { ...fixture, estabelecimento: { cnpj: '12345678000195' } }]) assert.throws(() => provider.parseCnpjCompany(value, '06990590000123'), /dados válidos/);
});
await test('consulta somente host fixo por HTTPS, sem cookies ou redirects, com timeout', async () => {
  await provider.fetchCnpjCompany('06.990.590/0001-23');
  const request = requests.at(-1);
  assert.equal(request.url, 'https://api.opencnpj.com.br/cnpj/06990590000123');
  assert.equal(request.init.credentials, 'omit'); assert.equal(request.init.redirect, 'error');
  assert.equal(request.init.cache, 'no-store'); assert.ok(request.init.signal instanceof AbortSignal);
});
await test('documento inválido não gera tráfego externo', async () => {
  requests = [];
  await assert.rejects(() => provider.fetchCnpjCompany('123.456.789-09'), /CNPJ válido/);
  assert.equal(requests.length, 0);
});
await test('404 e 429 orientam recuperação manual', async () => {
  fetchImpl = async () => new Response(null, { status: 404 });
  await assert.rejects(() => provider.fetchCnpjCompany('06990590000123'), /não encontrado/);
  fetchImpl = async () => new Response(null, { status: 429 });
  await assert.rejects(() => provider.fetchCnpjCompany('06990590000123'), /limite/);
});
await test('falhas de rede, timeout e erro upstream não expõem diagnósticos', async () => {
  for (const error of [new Error('SECRET_URL'), new DOMException('SECRET_TIMEOUT', 'TimeoutError')]) {
    fetchImpl = async () => { throw error; };
    await assert.rejects(() => provider.fetchCnpjCompany('06990590000123'), error => /indisponível/.test(error.message) && !/SECRET/.test(error.message));
  }
  fetchImpl = async () => new Response('SECRET_PROVIDER_ERROR', { status: 500 });
  await assert.rejects(() => provider.fetchCnpjCompany('06990590000123'), /indisponível/);
});
await test('limita corpo da resposta e rejeita JSON inválido', async () => {
  fetchImpl = async () => new Response('x'.repeat(512001));
  await assert.rejects(() => provider.fetchCnpjCompany('06990590000123'), /dados válidos/);
  fetchImpl = async () => new Response('not-json');
  await assert.rejects(() => provider.fetchCnpjCompany('06990590000123'), /dados válidos/);
});

let session = { user: { id: 'u1' } }, denied = false, rateAllowed = true, externalCalls = 0;
const action = load('app/clientes/cnpj-actions.ts', {
  '../../lib/tenant': { getSession: async () => session, getActiveOrganizationId: async () => 'org1' },
  '../../lib/authorization': { requireTenantFeature: async (id, feature, write) => { assert.equal(id, 'org1'); assert.equal(feature, 'clients'); assert.equal(write, true); if (denied) throw new Error('denied'); } },
  '../../lib/data-mode': { isDatabaseDataMode: true },
  '../../lib/rate-limit': { checkRateLimit: async (key, limit) => { assert.equal(key, 'cnpj-lookup:org1:u1'); assert.equal(limit, 20); return { allowed: rateAllowed }; } },
  '../../lib/cnpj': cnpj,
  '../../lib/cnpj-lookup': { CnpjLookupError: provider.CnpjLookupError, fetchCnpjCompany: async () => { externalCalls++; return provider.parseCnpjCompany(fixture, '06990590000123'); } },
});
await test('action exige sessão e permissão de escrita antes de consultar', async () => {
  session = null;
  assert.equal((await action.lookupClientCnpj('06990590000123')).success, false);
  session = { user: { id: 'u1' } }; denied = true;
  assert.equal((await action.lookupClientCnpj('06990590000123')).success, false);
  assert.equal(externalCalls, 0); denied = false;
});
await test('action recusa CPF, payload inválido e limite excedido sem consulta externa', async () => {
  for (const input of [null, {}, '12345678909', 'x'.repeat(100)]) assert.equal((await action.lookupClientCnpj(input)).success, false);
  rateAllowed = false;
  assert.match((await action.lookupClientCnpj('06990590000123')).error, /muitas consultas/);
  assert.equal(externalCalls, 0); rateAllowed = true;
});
await test('action autorizada devolve dados sem gravar cliente', async () => {
  const result = await action.lookupClientCnpj('06990590000123');
  assert.equal(result.success, true); assert.equal(externalCalls, 1); assert.equal(result.data.companyName, 'EMPRESA DE TESTE LTDA');
});
console.log(`${passed} CNPJ scenarios passed (mocked network and auth; no database).`);
