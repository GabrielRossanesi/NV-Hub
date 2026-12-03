import Link from 'next/link';
import { guardPlatformPage } from '../../../lib/platform-page';
import { permissionCatalog, permissionDecision, roleLabels, platformDecision } from '../../../lib/access-policy';
import { isDatabaseDataMode } from '../../../lib/data-mode';
import PageHeader from '../../../components/ui/page-header';

const platformActions = [
  ['overview', 'Visão SaaS'],
  ['companies', 'Gerenciar empresas'],
  ['users', 'Gerenciar vínculos das empresas'],
  ['permissions', 'Consultar matriz'],
  ['staff', 'Cadastrar operadores'],
  ['support.read', 'Consultar operação em suporte'],
  ['support.write', 'Alterar operação em suporte'],
] as const;
const platformRoles = [
  ['platform_admin', 'Administrador da plataforma'],
  ['operator', 'Operador'],
] as const;

function PermissionCell({ allowed }: { allowed: boolean }) {
  return <td className={`p-3 ${allowed ? 'text-success' : 'text-foreground-muted'}`}>{allowed ? 'Permitido' : 'Negado'}</td>;
}

export default async function PermissionsPage() {
  if (isDatabaseDataMode) await guardPlatformPage('permissions');

  return <div className="min-w-0 space-y-6">
    <PageHeader variant="operational" eyebrow="Administração" title="Permissões"
      description="Consulte os padrões de cada papel. Para alterar exceções ou delegações, abra a ficha do usuário e selecione o vínculo com a empresa."
      actions={isDatabaseDataMode && <Link href="/admin/usuarios" className="inline-flex min-h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">Gerenciar acessos de usuários</Link>}
    />
    <section className="space-y-3">
      <h2 id="tenant-permissions" className="font-semibold">Equipe da empresa</h2>
      <p className="text-sm text-foreground-muted">A matriz considera uma empresa, um vínculo e um módulo ativos. As exceções do vínculo podem alterar o resultado. Gerenciar depende de Consultar.</p>
      <div role="region" aria-labelledby="tenant-permissions" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface focus-visible:outline-2 focus-visible:outline-primary">
        <table aria-labelledby="tenant-permissions" className="w-full text-left text-sm">
          <thead className="bg-surface-subtle"><tr><th scope="col" className="p-3">Módulo / ação</th>{Object.values(roleLabels).map(label => <th scope="col" className="p-3" key={label}>{label}</th>)}</tr></thead>
          <tbody>{permissionCatalog.map(({ key, label, action }) => <tr key={key} className="border-t border-border">
            <th scope="row" className="p-3 font-medium">{label}<span className="block text-caption text-foreground-muted">{action}</span></th>
            {Object.keys(roleLabels).map(role => <PermissionCell key={role} allowed={permissionDecision(role, key).allowed} />)}
          </tr>)}</tbody>
        </table>
      </div>
    </section>
    <section className="space-y-3">
      <h2 id="platform-permissions" className="font-semibold">Equipe NV Hub</h2>
      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
        <table aria-labelledby="platform-permissions" className="w-full text-left text-sm">
          <thead className="bg-surface-subtle"><tr><th scope="col" className="p-3">Ação</th>{platformRoles.map(([role, label]) => <th scope="col" className="p-3" key={role}>{label}</th>)}</tr></thead>
          <tbody>{platformActions.map(([key, label]) => <tr key={key} className="border-t border-border">
            <th scope="row" className="p-3 font-medium">{label}</th>
            {platformRoles.map(([role]) => <PermissionCell key={role} allowed={platformDecision(role, key)} />)}
          </tr>)}</tbody>
        </table>
      </div>
    </section>
  </div>;
}
