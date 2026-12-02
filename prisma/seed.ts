import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { hashPassword } from 'better-auth/crypto';
import { assertPasswordLength } from '../lib/password-policy';

async function main() {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL === '1' || process.env.NVHUB_ENABLE_LOCAL_SEED !== '1') {
    throw new Error('Seed local não autorizado.');
  }
  if (process.env.ALLOW_DESTRUCTIVE_SEED === 'true') throw new Error('O seed preserva os dados existentes.');

  const target = new URL(process.env.NVHUB_SEED_DATABASE_URL ?? '');
  if (!['postgresql:', 'postgres:'].includes(target.protocol) || target.hostname !== '127.0.0.1' ||
      target.pathname !== '/nvhub_seed' || target.username !== 'nvhub_seed' || !target.password || target.search || target.hash) {
    throw new Error('Destino do seed inválido.');
  }

  const operatorPassword = process.env.SEED_OPERATOR_PASSWORD;
  const clientPassword = process.env.SEED_CLIENT_PASSWORD;
  assertPasswordLength(operatorPassword);
  assertPasswordLength(clientPassword);
  if (operatorPassword.normalize('NFKC') === clientPassword.normalize('NFKC')) throw new Error('Use senhas independentes.');

  const prisma = new PrismaClient({ datasourceUrl: target.toString() });
  try {
    const [connection] = await prisma.$queryRaw<{ database: string; role: string; address: string }[]>`
      SELECT current_database() AS database, current_user AS role, host(inet_server_addr()) AS address
    `;
    if (connection?.database !== 'nvhub_seed' || connection.role !== 'nvhub_seed' || connection.address !== '127.0.0.1') {
      throw new Error('Identidade do banco de seed inválida.');
    }

    const [operatorHash, clientHash] = await Promise.all([hashPassword(operatorPassword), hashPassword(clientPassword)]);
    await prisma.$transaction(async tx => {
      for (const fixture of [
        { slug: 'nv-hub-admin', orgName: 'NV Hub Admin', planId: 'enterprise', email: 'operator@nvhub.com.br', name: 'Operador NV Hub', platformRole: 'operator', password: operatorHash },
        { slug: 'power-ponto', orgName: 'Power & Ponto', planId: 'pro', email: 'admin@demo.nvhub.com.br', name: 'Admin Power & Ponto', platformRole: null, password: clientHash },
      ]) {
        const organization = await tx.organization.upsert({
          where: { slug: fixture.slug },
          create: { slug: fixture.slug, name: fixture.orgName, planId: fixture.planId, features: { create: { financial: true } } },
          update: {},
        });
        const existing = await tx.user.findUnique({ where: { email: fixture.email }, select: { id: true } });
        if (!existing) {
          const userId = randomUUID();
          await tx.user.create({ data: {
            id: userId, email: fixture.email, name: fixture.name, emailVerified: true, platformRole: fixture.platformRole,
            accounts: { create: { providerId: 'credential', accountId: userId, password: fixture.password } },
            memberships: { create: { organizationId: organization.id, role: 'owner' } },
          } });
        }
      }
    });
    console.log('Seed local concluído.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error('Seed bloqueado ou indisponível. Confira a configuração do banco descartável e as senhas locais.');
  process.exitCode = 1;
});
