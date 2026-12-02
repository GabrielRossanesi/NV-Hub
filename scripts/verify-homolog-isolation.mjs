import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { appEnvironment, ROOT, HomologationError, safeFailure } from './homologacao/guard.mjs';

// Le somente nomes/valores em memoria; publica apenas contagens e resultado.
// Child carrega os .env reais, mas recebe todas as chaves neutralizadas antes.
try {
  const envKeys = new Set();
  for (const file of ['.env', '.env.local', '.env.production', '.env.production.local', '.env.development', '.env.development.local', '.env.test', '.env.test.local']) {
    try { Object.keys(parseEnv(await readFile(resolve(ROOT, file), 'utf8'))).forEach(key => envKeys.add(key)); }
    catch (error) { if (error.code !== 'ENOENT') throw new HomologationError('environment-inventory-unreadable'); }
  }
  const context = {
    manifest: { appOrigin: 'http://127.0.0.1:3002' }, deny: { envKeys: [...envKeys] },
    secrets: { HOMOLOG_DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:1/never_connect?schema=public', HOMOLOG_DIRECT_URL: 'postgresql://synthetic_migrator:synthetic@127.0.0.1:1/never_connect?schema=public', HOMOLOG_AUTH_SECRET: 'synthetic-build-secret-exclusive-123456' },
  };
  const env = appEnvironment(context);
  const code = `const {loadEnvConfig}=require('@next/env');loadEnvConfig(process.cwd(),false,{info(){},error(){}});const expected=JSON.parse(process.argv[1]);if(!Object.entries(expected).every(([key,value])=>process.env[key]===value))process.exit(2);`;
  const child = spawnSync(process.execPath, ['-e', code, JSON.stringify(Object.fromEntries([...envKeys, 'DATABASE_URL', 'DIRECT_URL', 'BETTER_AUTH_SECRET', 'NVHUB_HOMOLOGATION'].map(key => [key, env[key]])))], { cwd: ROOT, env, stdio: 'ignore', windowsHide: true, timeout: 15000 });
  if (child.status !== 0) throw new HomologationError('next-environment-fallback-detected');
  console.log(`CONFIG_ISOLATION_OK: ${envKeys.size} chaves inventariadas; Next nao recuperou valores dos .env; nenhuma conexao.`);
} catch (error) { safeFailure(error); }
