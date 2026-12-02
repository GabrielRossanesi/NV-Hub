import { readFile } from 'node:fs/promises';

// Apenas inspeção local; não conecta ao banco e não imprime valores/credenciais.
const values = {};
const sources = {};
const keys = ['DATABASE_URL', 'DIRECT_URL', 'SUPABASE_DATABASE_URL', 'SUPABASE_DIRECT_URL'];
for (const file of ['.env', '.env.local']) {
  try {
    for (const line of (await readFile(file, 'utf8')).split(/\r?\n/)) {
      const match = /^\s*(DATABASE_URL|DIRECT_URL|SUPABASE_DATABASE_URL|SUPABASE_DIRECT_URL)\s*=\s*(.*)$/.exec(line);
      if (match) {
        values[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
        sources[match[1]] = file;
      }
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
}
// Variáveis já exportadas prevalecem sobre arquivos, como no runtime.
for (const key of keys) if (process.env[key] !== undefined) {
  values[key] = process.env[key];
  sources[key] = 'process.env';
}
console.log('Inspeção de process.env > .env.local > .env; não lê .env.production* ou .env.development*. Prisma CLI não carrega .env.local automaticamente. Não conecta nem comprova isolamento.');
for (const key of keys) {
  if (!values[key]) { console.log(`${key}: ausente localmente`); continue; }
  try {
    const url = new URL(values[key]);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    const provider = /(^|\.)supabase\.(com|co)$/.test(url.hostname) ? 'Supabase'
      : /(^|\.)railway\.(app|internal)$|(^|\.)rlwy\.net$/.test(url.hostname) ? 'Railway' : 'outro';
    console.log(JSON.stringify({ variable: key, source: sources[key], usage: key === 'DATABASE_URL' ? 'Prisma runtime' : key === 'DIRECT_URL' ? 'Prisma migrations' : 'auxiliar; não consumida pelo schema', provider, loopback, environment: 'isolamento não comprovado; tratar como produção', port: url.port || '5432', sslRequired: ['require', 'verify-full', 'verify-ca'].includes(url.searchParams.get('sslmode')), pgbouncer: url.searchParams.get('pgbouncer') === 'true', singleConnection: url.searchParams.get('connection_limit') === '1' }));
  } catch { console.log(`${key}: formato inválido (valor oculto)`); }
}
