import { readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ROOT, loadAuthorization, preflight, consumeAuthorization, safeFailure } from './homologacao/guard.mjs';
import { requireState } from './homologacao/gate2b-local.mjs';
import { validateGate2CContext } from './homologacao/gate2c-local.mjs';
import { cleanupRun, validateRunClaim } from './homologacao/cleanup-local.mjs';

async function main() {
  const mode = process.argv[2] || '--plan';
  requireState(['--plan','--apply'].includes(mode) && process.argv.length <= 3, 'gate2c-cleanup-option-invalid');
  const context = await loadAuthorization(mode === '--apply' ? 'cleanup' : 'inspect');
  validateGate2CContext(context);
  const claimPath = resolve(ROOT, '.homologacao/gate2c-active-run.json');
  const claimBytes = await readFile(claimPath);
  const claim = JSON.parse(claimBytes.toString('utf8'));
  validateRunClaim(claim, context);
  await preflight({ ...context, operation: 'cleanup' }, true);
  if (mode === '--apply') await consumeAuthorization(context);
  const { PrismaClient } = await import('@prisma/client');
  const client = new PrismaClient({ datasourceUrl: context.secrets.HOMOLOG_DATABASE_URL, log: [] });
  try {
    const result = await cleanupRun(client, claim.runId, mode === '--apply');
    if (mode === '--apply') {
      await writeFile(resolve(ROOT, `.homologacao/receipts/${context.manifest.authorization.id}-cleanup-result.json`), JSON.stringify({ runId: claim.runId, ...result }), { flag: 'wx', mode: 0o600 });
      requireState((await readFile(claimPath)).equals(claimBytes), 'gate2c-active-claim-changed');
      await unlink(claimPath);
    }
    console.log(JSON.stringify({ mode, runId: claim.runId, ...result }, null, 2));
  } finally { await client.$disconnect(); }
}
main().catch(safeFailure);
