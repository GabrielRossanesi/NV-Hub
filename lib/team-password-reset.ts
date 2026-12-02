import { parseOverrides, permissionDecision, type MembershipRole } from './access-policy';

type Member = { organizationId: string; role: string; disabledAt: Date | string | null };
type Target = { id: string; platformRole: string | null; memberships: Member[] };
type Manager = { role: string; disabledAt?: Date | string | null; permissionOverrides?: unknown };

/** A password belongs to the identity, not to one of its company memberships. */
export function passwordResetRestriction(target: Target, executor: { id: string; platformRole?: string | null }, context: {
  organizationId?: string; platform: boolean; readOnly?: boolean; manager?: Manager | null;
}): string | null {
  if (context.readOnly) return 'A visualização de suporte é somente leitura.';
  if (target.id === executor.id) return 'Altere sua própria senha em Minha conta.';
  if (target.platformRole === 'platform_admin' || target.platformRole && (!context.platform || executor.platformRole !== 'platform_admin')) return 'Esta conta exige recuperação de acesso pela administração da plataforma.';
  if (!target.memberships.length) return 'A conta não possui vínculo com uma empresa.';
  if (context.platform) return null;
  const manager = context.manager;
  if (!manager || manager.disabledAt || !permissionDecision(manager.role, 'team.write', parseOverrides(manager.permissionOverrides)).allowed) return 'Seu acesso não permite gerenciar senhas da equipe.';
  const member = target.memberships.find(m => m.organizationId === context.organizationId);
  if (!member) return 'Usuário indisponível nesta empresa.';
  const rank: Record<MembershipRole, number> = { owner: 4, admin: 3, member: 2, viewer: 1 };
  if (!(member.role in rank) || !(manager.role in rank) || rank[member.role as MembershipRole] >= rank[manager.role as MembershipRole]) return 'Somente contas abaixo do seu papel na hierarquia podem ter a senha redefinida.';
  if (target.memberships.some(m => m.organizationId !== context.organizationId)) return 'A recuperação desta conta deve ser feita pela administração da plataforma, pois a senha também protege outros vínculos.';
  return null;
}
