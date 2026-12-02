import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { ROOT, HomologationError, migrationInventory, loadAuthorization, preflight, consumeAuthorization, safeFailure, installAppEnvironment, readConnection, validateConnection } from './homologacao/guard.mjs';
import { runTool } from './homologacao/process.mjs';

async function main() {
  const operation = process.argv[2] || 'check';
  if (!['inventory', 'check', 'inspect', 'diff', 'migrate', 'provision'].includes(operation)) throw new HomologationError('operation-unknown');
  if (operation === 'inventory') {
    console.log(JSON.stringify(await migrationInventory(), null, 2));
    return;
  }
  const context = await loadAuthorization(operation === 'check' ? (process.argv[3] || 'inspect') : operation === 'diff' ? 'inspect' : operation);
  console.log(`HOMOLOG_CONFIG_OK: ${context.manifest.targetMode ?? 'supabase-isolated'}; operação=${context.operation}; ainda sem escrita`);
  if (operation === 'check') return;
  await preflight(context, ['provision', 'diff'].includes(operation));
  if (operation === 'inspect') { console.log('HOMOLOG_READONLY_OK: identidade, roles e histórico conferidos; não é homologação funcional'); return; }
  if (operation === 'diff') {
    await runTool('node_modules/prisma/build/index.js', ['migrate', 'diff', '--from-schema-datasource', 'prisma/schema.prisma', '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code'], context);
    console.log('HOMOLOG_SCHEMA_DIFF_OK: catalogo corresponde ao schema Prisma; leitura, sem shadow database');
    return;
  }
  await consumeAuthorization(context);
  if (operation === 'migrate') {
    await runTool('node_modules/prisma/build/index.js', ['migrate', 'deploy'], context);
    // Runtime recebe DML manualmente depois das migrations; não lhe conceder
    // acesso de escrita ao histórico _prisma_migrations via default privileges.
    const { PrismaClient } = await import('@prisma/client');
    const direct = new PrismaClient({ datasourceUrl: context.secrets.HOMOLOG_DIRECT_URL, log: [] });
    try { validateConnection(await readConnection(direct, 'migration', context), context, 'migration', true); }
    finally { await direct.$disconnect(); }
    console.log('HOMOLOG_MIGRATION_OK: aplicar/revisar grants de runtime conforme o guia antes dos testes');
  } else if (operation === 'provision') {
    installAppEnvironment(context);
    const { PrismaClient } = await import('@prisma/client');
    const { provision } = await import(pathToFileURL(resolve(ROOT, 'scripts/homologacao/synthetic.mjs')).href);
    const client = new PrismaClient({ datasourceUrl: context.secrets.HOMOLOG_DATABASE_URL, log: [] });
    try { await provision(client, context); console.log('HOMOLOG_SYNTHETIC_OK: massa sintética provisionada; credenciais e tokens omitidos'); }
    finally { await client.$disconnect(); }
  }
}
main().catch(safeFailure);
