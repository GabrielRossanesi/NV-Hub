import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { ROOT, HomologationError, appEnvironment } from './guard.mjs';

// Nunca encaminhar stdout/stderr do driver/CLI: erros podem conter credenciais.
export function runTool(entry, args, context) {
  return new Promise((accept, reject) => {
    const child = spawn(process.execPath, [resolve(ROOT, entry), ...args], { cwd: ROOT, env: appEnvironment(context), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.resume(); child.stderr.resume();
    child.once('error', () => reject(new HomologationError('local-tool-start-failed')));
    child.once('exit', code => code === 0 ? accept() : reject(new HomologationError('local-tool-failed-output-suppressed')));
  });
}

export async function startOwnedServer(context, lifecycle = () => {}) {
  lifecycle('server-starting',{});
  // HTTP autenticado só usa o filho criado aqui, nunca um servidor arbitrário.
  await new Promise((accept, reject) => {
    const probe = createServer();
    probe.once('error', () => reject(new HomologationError('local-port-not-free')));
    probe.listen(Number(context.origin.port), '127.0.0.1', () => probe.close(accept));
  });
  const child = spawn(process.execPath, [resolve(ROOT, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', context.origin.port], { cwd: ROOT, env: appEnvironment(context), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const pid=Number.isSafeInteger(child.pid)?child.pid:null;
  lifecycle('server-spawned',{pid});
  child.once('exit',exit=>lifecycle('server-exited',{pid,exit}));
  try {
    await new Promise((accept, reject) => {
      let output = '',ready=false;
      const timeout = setTimeout(() => reject(new HomologationError('local-server-timeout')), 30000);
      child.once('error', () => { clearTimeout(timeout); reject(new HomologationError('local-server-start-failed')); });
      child.once('exit', () => { clearTimeout(timeout); reject(new HomologationError('local-server-exited')); });
      child.stdout.on('data', chunk => {
        output = (output + chunk.toString()).slice(-4000);
        if (!ready && output.includes('Ready in')) { ready=true;clearTimeout(timeout); lifecycle('server-ready',{pid});accept(); }
      });
      child.stderr.resume();
    });
  } catch (error) { lifecycle('server-start-failed',{pid});child.kill(); throw error; }
  return { assertRunning() { if (child.exitCode !== null || child.killed) throw new HomologationError('owned-server-stopped'); }, async stop() {
    if (child.exitCode !== null || child.signalCode !== null) {lifecycle('server-stopped',{pid,exit:child.exitCode});return;}
    lifecycle('server-stop-requested',{pid});
    await new Promise((accept, reject) => {
      const timeout = setTimeout(() => {lifecycle('server-stop-failed',{pid});reject(new HomologationError('owned-server-stop-timeout'));}, 10000);
      child.once('exit', exit => { clearTimeout(timeout);lifecycle('server-stopped',{pid,exit});accept(); });
      child.kill();
    });
  } };
}
