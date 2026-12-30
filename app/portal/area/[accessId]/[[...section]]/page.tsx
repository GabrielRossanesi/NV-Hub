import { notFound } from 'next/navigation';
import { requirePortalAccess } from '../../../../../lib/portal-access';
import { portalPeriod } from '../../../../../lib/portal-period';
import { isPortalModule } from '../../../../../lib/portal-policy';
import { PortalLeadDetail, PortalLeadsList } from '../../../portal-leads-view';
import PortalOverviewPage from '../../../portal-overview';
import { PortalAccountView, PortalNotifications } from '../../../portal-notifications';
import { PortalReportDetail, PortalReportList, PortalResultsReport } from '../../../portal-reports-view';
import { PortalSocialList, PortalPublicationDetail } from '../../../portal-social-view';
import PortalAdsView from '../../../portal-ads-view';
import PortalShell from '../../../portal-shell';
import { PortalEmpty, PortalTitle } from '../../../portal-ui';

type Query = Record<string, string | string[] | undefined>;

export default async function PortalArea({ params, searchParams }: { params: Promise<{ accessId: string; section?: string[] }>; searchParams: Promise<Query> }) {
  const [{ accessId, section = [] }, query] = await Promise.all([params, searchParams]);
  const [module, id] = section;
  if (section.length > 2 || (module && !isPortalModule(module) && !['conta', 'avisos'].includes(module)) || (id && !['leads', 'social', 'reports'].includes(module))) notFound();
  const access = await requirePortalAccess(accessId, module && isPortalModule(module) ? module : undefined);
  let content: React.ReactNode;
  switch (module) {
    case 'leads': content = id ? <PortalLeadDetail access={access} id={id} /> : <PortalLeadsList access={access} query={query} />; break;
    case 'social': content = id ? <PortalPublicationDetail access={access} id={id} query={query} /> : <PortalSocialList access={access} query={query} />; break;
    case 'meta': case 'google': content = <PortalAdsView access={access} provider={module} query={query} />; break;
    case 'reports': content = id === 'resultados' ? <PortalResultsReport access={access} query={query} />
      : id ? <PortalReportDetail access={access} id={id} /> : <PortalReportList access={access} query={query} />; break;
    case 'conta': content = <PortalAccountView access={access} />; break;
    case 'avisos': content = <PortalNotifications access={access} query={query} />; break;
    case 'sites': {
      const sites = access.client.contractedServices.filter(service => service.portalModule === 'sites' && service.portalUrl);
      content = <><PortalTitle title="Sites e páginas" />{sites.length ? <ul className="portal-card divide-y divide-border">{sites.map((site, index) => <li key={index} className="py-3"><a className="break-words font-semibold text-primary hover:underline" href={site.portalUrl!} target="_blank" rel="noreferrer">{site.service.name}</a></li>)}</ul> : <PortalEmpty>A equipe ainda não adicionou sites ou páginas.</PortalEmpty>}</>;
      break;
    }
    default: content = <PortalOverviewPage access={access} period={portalPeriod(query)} query={query} />;
  }
  return <PortalShell access={access} section={module}>{content}</PortalShell>;
}
