'use server';

import { logServerError, actionError } from '../../lib/action-errors';
import { isDatabaseDataMode } from '../../lib/data-mode';
import prisma from '../../lib/prisma';
import { getSession } from '../../lib/tenant';
import { hashPassword } from 'better-auth/crypto';
import { serializable } from '../../lib/transaction';
import { assertPasswordLength } from '../../lib/password-policy';

export async function changeFirstPasswordAction(
  passwordRaw: string,
  confirmPasswordRaw: string
) {
  if (!isDatabaseDataMode) throw new Error('Operação de banco indisponível no sandbox.');
  const session = await getSession();
  if (!session) {
    throw new Error('Não autorizado: Sessão não encontrada.');
  }

  const userId = session.user.id;

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { mustChangePassword: true, email: true },
    });

    if (!user) {
      throw new Error('Usuário não encontrado.');
    }

    if (!user.mustChangePassword) {
      throw new Error('A alteração de senha inicial não é exigida para sua conta.');
    }

    assertPasswordLength(passwordRaw);

    if (passwordRaw !== confirmPasswordRaw) {
      throw new Error('A nova senha e a confirmação de senha não coincidem.');
    }

    const hashedPassword = await hashPassword(passwordRaw);

    await serializable(async (tx) => {
      // A sessão pode ter sido revogada durante o hash ou por um reset concorrente.
      const currentSession = await tx.session.findFirst({
        where: { id: session.session.id, userId, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
      if (!currentSession) throw new Error('Sessão expirada ou revogada. Entre novamente.');

      // Consome a exigência dentro da transação: uma segunda requisição não
      // pode sobrescrever a senha que acabou de ser definida pela primeira.
      const claimed = await tx.user.updateMany({
        where: { id: userId, mustChangePassword: true },
        data: { mustChangePassword: false, passwordChangedAt: new Date() },
      });
      if (claimed.count !== 1) throw new Error('A alteração de senha inicial não é exigida para sua conta.');

      // 1. Update the password hash in the Account table
      const credentials = await tx.account.updateMany({
        where: {
          userId,
          providerId: 'credential',
        },
        data: {
          password: hashedPassword,
        },
      });

      if (credentials.count !== 1) throw new Error('Conta de senha indisponível.');
      await tx.session.deleteMany({ where: { userId, id: { not: session.session.id } } });
      await tx.personalEvent.create({ data: { userId, action: 'PASSWORD_CHANGED' } });
      // 3. Find active organization associated with user
      const firstMembership = await tx.member.findFirst({
        where: { userId },
      });

      // 4. Create Audit Log
      if (firstMembership) await tx.auditLog.create({
        data: {
          action: 'USER_FIRST_PASSWORD_CHANGED',
          target: userId,
          organizationId: firstMembership.organizationId,
          userId,
        },
      });
    });

    return { success: true };
  } catch (error) {
    logServerError('password.firstChange', error);
    const message = actionError(error, 'Erro ao alterar a senha.');
    throw new Error(message);
  }
}

export async function checkMustChangePasswordAction() {
  if (!isDatabaseDataMode) return { mustChange: false };
  const session = await getSession();
  if (!session) return { mustChange: false };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { mustChangePassword: true }
  });

  return { mustChange: !!user?.mustChangePassword };
}
