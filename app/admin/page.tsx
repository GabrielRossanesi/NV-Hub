import Link from 'next/link';
import { getSaasOverview } from './actions';
import { isDatabaseDataMode } from '../../lib/data-mode';
import { guardPlatformPage } from '../../lib/platform-page';
import PageHeader from '../../components/ui/page-header';
import { AdminRefresh } from '../../components/admin/refresh';
export default async function SaasOverview() {
  if (!isDatabaseDataMode) return <p className="text-sm text-foreground-muted">A Visão SaaS exige uma conexão autenticada ao banco. O sandbox não contém métricas de assinantes.</p>;
  await guardPlatformPage('overview');
  const data = await getSaasOverview();
  const active = data.organizations.filter(org => !org.archivedAt && org.isActive);
  const attention = data.organizations.filter(org => !org.isActive || !org._count.members);
  return <div className="space-y-6"><PageHeader variant="operational" eyebrow="Administração" title="Visão SaaS" description="Empresas assinantes e acessos à plataforma NV Hub." actions={<AdminRefresh />} />
    <section aria-label="Resumo da plataforma" className="grid grid-cols-2 divide-x divide-border rounded-lg border border-border bg-surface sm:grid-cols-4">{[['Empresas', data.organizations.length], ['Ativas', active.length], ['Identidades', data.users], ['Vínculos ativos', data.members]].map(([label, value]) => <div key={label} className="p-4 sm:p-5"><p className="text-label text-foreground-muted">{label}</p><p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p></div>)}</section>
    <div className="flex flex-wrap gap-3 text-sm"><Link className="text-primary underline-offset-4 hover:underline" href="/empresas">Gerenciar empresas</Link><Link className="text-primary underline-offset-4 hover:underline" href="/admin/usuarios">Gerenciar usuários</Link></div>
    <section className="overflow-hidden rounded-lg border border-border bg-surface"><div className="border-b border-border p-5"><h2 className="font-semibold">Empresas que precisam de atenção</h2><p className="mt-1 text-label text-foreground-muted">Suspensas, arquivadas ou sem vínculos de equipe.</p></div>{attention.length ? attention.map(org => <div key={org.id} className="nv-admin-row flex flex-wrap items-center justify-between gap-3 border-b border-border p-4 last:border-0"><div><p className="font-medium">{org.name}</p><p className="text-label text-foreground-muted">{org.archivedAt ? 'Arquivada' : !org.isActive ? 'Suspensa' : 'Sem equipe'} · Plano {org.planId}</p></div><Link href={`/empresas?empresa=${encodeURIComponent(org.id)}`} className="text-label font-semibold text-primary">Abrir empresa</Link></div>) : <p className="p-5 text-sm text-foreground-muted">Nenhuma empresa precisa de atenção por estes critérios.</p>}</section>
    <p className="text-caption text-foreground-muted">Atualizado em {new Date(data.updatedAt).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}. Identidades são contas únicas; vínculos representam participações nas empresas.</p>
    <section className="border-t border-border pt-5"><h2 className="text-sm font-semibold">Armazenamento</h2><p className="mt-1 text-sm text-foreground-muted">A infraestrutura atual não fornece ocupação nem limite configurado de arquivos por empresa.</p></section>
  </div>;
}
