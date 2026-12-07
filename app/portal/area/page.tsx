import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getPortalSession, portalAccessWhere, portalFeatures } from '../../../lib/portal-access';
import { portalPath } from '../../../lib/portal-policy';
import prisma from '../../../lib/prisma';
import { PortalSignOut } from '../portal-forms';

export default async function PortalClients({ searchParams }: { searchParams: Promise<{ escolher?: string }> }) {
  const [session, query] = await Promise.all([getPortalSession(), searchParams]);
  if (!session) redirect('/portal/entrar');
  const account = await prisma.user.findUnique({ where: { id: session.user.id }, select: { portalOnly: true } });
  const records = account?.portalOnly ? await prisma.clientPortalAccess.findMany({ where: portalAccessWhere(session.user.id),
    select: { id: true, client: { select: { companyName: true, organization: { select: { name: true, planId: true, features: { select: { clients: true, publications: true } } } } } } },
    orderBy: [{ client: { companyName: 'asc' } }, { id: 'asc' }], take: 100 }) : [];
  const available = records.filter(access => portalFeatures(access.client.organization).clients);
  if (available.length === 1 && query.escolher !== '1') redirect(portalPath(available[0].id));
  return <main className="customer-portal portal-brand-rule px-4 py-8">
    <section className="portal-card mx-auto max-w-xl space-y-5 !p-6 sm:!p-8">
      <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-semibold tracking-tight">Seus acessos</h1><PortalSignOut /></div>
      {!available.length ? <p className="text-sm text-foreground-muted">Esta conta está sem acesso ativo ao portal. Confira o e-mail conectado ou fale com a equipe que presta seu serviço.</p> :
        <ul className="divide-y divide-border">{available.map(({ id, client }) => <li key={id}>
          <Link href={portalPath(id)} prefetch={false} className="block py-3 hover:text-primary"><strong>{client.companyName}</strong><span className="block text-sm text-foreground-muted">{client.organization.name}</span></Link>
        </li>)}</ul>}
    </section>
  </main>;
}
