import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../../', import.meta.url));
const requirePackage = createRequire(import.meta.url);
let ip = 0;

// Mesmo padrão de carregamento de test-portal.mjs. Cada sessão tem módulos e Prisma próprios.
// Adaptar somente a identidade sintética e o ambiente Next. Permissões, SQL e retries são os do app.
export function actions(db, id) {
  const modules = new Map();
  let checkpoint;
  function load(source) {
    const file = resolve(root, source + '.ts');
    if (modules.has(file)) return modules.get(file);
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
    } });
    const mod = { exports: {} };
    modules.set(file, mod.exports);
    const dependency = key => {
      if (key.startsWith('.')) return load(resolve(dirname(file), key));
      if (key === 'next/headers') return { headers: async () => new Headers({ 'x-test-ip': '192.0.2.' + ++ip }) };
      if (key === 'next/cache') return { revalidatePath() {} };
      return requirePackage(key);
    };
    new Function('exports', 'require', 'module', outputText)(mod.exports, dependency, mod);
    return mod.exports;
  }
  modules.set(resolve(root, 'lib/auth.ts'), { auth: { api: { getSession: async () => {
    if (!id) return null;
    const session = await db.session.findUnique({ where: { id }, include: { user: true } });
    return session && { session, user: session.user };
  } } } });

  // Instrumentar a primeira passagem, sem bloquear a repetição de P2034.
  async function pause(name, tx) {
    if (checkpoint?.name !== name) return;
    const callback = checkpoint.callback;
    checkpoint = undefined;
    await callback(tx);
  }
  const instrumented = new Proxy(db, { get(client, prop) {
    if (prop !== '$transaction') return client[prop];
    return async (operation, options) => {
      await pause('beforeTransaction');
      return client.$transaction(tx => operation(new Proxy(tx, { get(target, model) {
        const delegate = target[model];
        if (!['publication','task','client','publicationDecision','auditLog','writeIntent'].includes(model)) return delegate;
        return new Proxy(delegate, { get(table, method) {
          if (!['update', 'updateMany', 'create', 'createMany'].includes(method)) return table[method];
          return async args => {
            await pause(model + '.' + method, tx);
            const result = await table[method](args);
            if (model === 'auditLog' && method === 'create') await pause('afterAudit', tx);
            return result;
          };
        } });
      } })), options);
    };
  } });
  modules.set(resolve(root, 'lib/prisma.ts'), { __esModule: true, default: instrumented, prisma: instrumented });
  return {
    at(name, callback) { assert(!checkpoint); checkpoint = { name, callback }; },
    clear() { checkpoint = undefined; },
    load, pub: load('app/publicacoes/actions'), tasks: load('app/tarefas/actions'),
    clients: load('app/clientes/actions'), portal: load('app/portal/customer-actions'),
  };
}

export async function backend(tx) {
  const [row] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid, txid_current()::text AS xid,
    current_setting('transaction_isolation') AS isolation`;
  assert.equal(row.isolation, 'serializable');
  return row;
}

export function barrier(lane, name) {
  const arrived = Promise.withResolvers();
  const release = Promise.withResolvers();
  const timer = setTimeout(() => {
    arrived.reject(new Error('Barreira não atingida'));
    release.resolve(false);
  }, 3800);
  lane.at(name, async tx => {
    arrived.resolve(tx ? await backend(tx) : null);
    assert(await release.promise, 'Barreira vencida');
  });
  return { arrived: arrived.promise, open() { clearTimeout(timer); lane.clear(); release.resolve(true); } };
}

// Os dois escritores chegam à mutação depois das leituras. Um pode ser liberado primeiro
// para impor a ordem dos commits. A barreira não usa sleep como prova de concorrência.
export async function race(report, [a, pointA, first], [b, pointB, second], ordered = false) {
  const x = barrier(a, pointA), y = barrier(b, pointB);
  const jobs = [Promise.resolve().then(first), Promise.resolve().then(second)];
  const finished = Promise.allSettled(jobs);
  try {
    const [one, two] = await Promise.all([x.arrived, y.arrived]);
    assert.notEqual(one.pid, two.pid);
    assert.notEqual(one.xid, two.xid);
    report('OK barreira SERIALIZABLE · PIDs ' + one.pid + ' / ' + two.pid + ' · XIDs ' + one.xid + ' / ' + two.xid);
    x.open();
    if (ordered) await jobs[0];
    y.open();
    return await Promise.all(jobs);
  } finally {
    x.open();
    y.open();
    await finished;
  }
}
