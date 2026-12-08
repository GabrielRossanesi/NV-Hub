import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { APIError, isAPIError } from 'better-auth/api';
for (const key of ['BETTER_AUTH_SECRET', 'DATABASE_URL', 'BETTER_AUTH_URL', 'NEXT_PUBLIC_APP_URL']) process.env[key] = 'synthetic-test-only';
const state = { disabled: false, portalOnly: false, mailConfigured: true, messages: [], sessions: [{ id: 'current', userId: 'person' }, { id: 'rotated', userId: 'person' }], events: [], passwordChanged: false };
const db = { user: { findUnique: async () => ({ disabledAt: state.disabled ? new Date() : null }), update: async () => { state.passwordChanged = true; },
  findFirst: async ({ where }) => where.portalOnly && state.portalOnly && !state.disabled ? { id: where.id } : null },
  session: { findFirst: async ({ where }) => state.sessions.find(s => s.id === where.id && s.userId === where.userId), updateMany: async ({ where, data }) => { const rows = state.sessions.filter(s => s.id === where.id && s.userId === where.userId); rows.forEach(s => Object.assign(s, data)); return { count: rows.length }; } },
  personalEvent: { create: async ({ data }) => state.events.push(data) }, $transaction: async fn => fn(db) };
globalThis.__accountHookFixture = { APIError, isAPIError, db, state };
const stubs = {
  'better-auth': 'export const betterAuth = value => ({ ...value, api: { resetPassword: async () => { globalThis.__accountHookFixture.state.resetMinimum = value.emailAndPassword.minPasswordLength; } } });',
  'better-auth/adapters/prisma': 'export const prismaAdapter = () => ({});',
  'better-auth/plugins': 'export const organization = () => ({}); export const twoFactor = () => ({});',
  'better-auth/api': 'export const createAuthMiddleware = fn => fn; export const {APIError, isAPIError} = globalThis.__accountHookFixture;',
  './prisma': 'export default globalThis.__accountHookFixture.db;',
  './password-policy': await readFile(new URL('../lib/password-policy.ts', import.meta.url), 'utf8'),
  './platform-security': await readFile(new URL('../lib/platform-security.ts', import.meta.url), 'utf8'),
  './action-errors': 'export const logServerError = () => {};',
  './rate-limit': 'export const trustedClientIpHeaders = [];',
  './portal-mail': 'const { state } = globalThis.__accountHookFixture; export const portalMailConfigured = () => state.mailConfigured; export const portalMailLink = path => `https://fixture.invalid${path}`; export const sendPortalEmail = async (...message) => state.messages.push(message);',
};
let code = ts.transpileModule(await readFile(new URL('../lib/auth.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
for (const [specifier, value] of Object.entries(stubs)) {
  const stub = ts.transpileModule(value, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const url = `data:text/javascript;base64,${Buffer.from(stub).toString('base64')}`;
  code = code.replaceAll(`'${specifier}'`, JSON.stringify(url)).replaceAll(`"${specifier}"`, JSON.stringify(url));
}
const { auth: config, resetPortalCredential } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
const beforeSession = config.databaseHooks.session.create.before;
state.disabled = true;
await assert.rejects(() => beforeSession({ userId: 'person' }, { path: '/sign-in/email' }));
state.disabled = false;
assert.equal((await beforeSession({ userId: 'person', mfaVerified: true }, { path: '/sign-in/email' })).data.mfaVerified, false);
assert.equal((await beforeSession({ userId: 'person' }, { path: '/two-factor/verify-totp' })).data.mfaVerified, true);
const input = { path: '/two-factor/verify-totp', body: { trustDevice: true } };
await config.hooks.before(input); assert.equal(input.body.trustDevice, false);
assert.equal(config.emailAndPassword.minPasswordLength, 15);
await resetPortalCredential('synthetic-token', 'x'.repeat(12));
assert.equal(state.resetMinimum, 12);
const session = { user: { id: 'person' }, session: { id: 'current' } };
await config.hooks.after({ path: '/two-factor/verify-totp', context: { returned: new APIError('BAD_REQUEST'), session } });
assert.equal(state.events.length, 0); assert.equal(state.sessions[0].mfaVerified, undefined);
await config.hooks.after({ path: '/two-factor/verify-totp', context: { returned: {}, session, newSession: { ...session, session: { id: 'rotated' } } } });
assert.equal(state.sessions[1].mfaVerified, true); assert.equal(state.sessions[0].mfaVerified, undefined); assert.equal(state.events.at(-1).action, 'MFA_VERIFIED');
await config.hooks.after({ path: '/change-password', body: { newPassword: 'not-logged' }, context: { returned: {}, session } });
assert.equal(state.passwordChanged, true); assert.equal(state.events.at(-1).action, 'PASSWORD_CHANGED'); assert.equal(JSON.stringify(state.events).includes('not-logged'), false);
await config.hooks.after({ path: '/revoke-other-sessions', context: { returned: {}, session } });
assert.equal(state.events.at(-1).action, 'OTHER_SESSIONS_REVOKED');
const verify = config.databaseHooks.verification.create.before;
const reset = { identifier: 'reset-password:fixture', value: 'person' };
assert.equal(await verify(reset), false);
state.portalOnly = true;
assert.equal(await verify(reset), undefined);
state.mailConfigured = false;
assert.equal(await verify(reset), false);
assert.equal(await verify({ identifier: 'mfa-fixture', value: 'person' }), undefined);
state.mailConfigured = true;
await config.emailAndPassword.sendResetPassword({ user: { email: 'person@example.invalid' }, token: 'private-link-token' });
assert(state.messages[0][2].includes('https://fixture.invalid/portal/redefinir#private-link-token'));
assert.equal(config.emailAndPassword.revokeSessionsOnPasswordReset, true);
console.log('Account auth hooks and portal-only password reset passed with the installed APIError type (mocked database, no network).');
