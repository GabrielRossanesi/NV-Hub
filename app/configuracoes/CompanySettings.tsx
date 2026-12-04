'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowUpRight, Building2, ShieldCheck } from 'lucide-react';
import { saveCompanySettings, type getCompanySettings } from '../clientes/ads-actions';
import type { getCompanyServices } from '../clientes/service-actions';
import CompanyServiceCatalog from './CompanyServiceCatalog';
import Button from '../../components/ui/button';
import Input from '../../components/ui/input';
import PageHeader from '../../components/ui/page-header';

type Settings = Awaited<ReturnType<typeof getCompanySettings>>;
export default function CompanySettings({ settings, catalog }: { settings: Settings; catalog: Awaited<ReturnType<typeof getCompanyServices>> }) {
  const router = useRouter();
  const [name, setName] = useState(settings.organization.name);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const clients = settings.clients.filter(client => client.companyName.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
  return <div className="space-y-section">
    <PageHeader variant="operational" title="Configurações da empresa" description={`Dados e integrações de ${settings.organization.name}.`} />
    <section className="grid gap-6 border-b border-border pb-6 lg:grid-cols-[1fr_2fr]">
      <div><h2 className="text-section-title font-semibold flex items-center gap-2"><Building2 className="h-4 w-4 text-primary" /> Dados da empresa</h2><p className="mt-2 text-sm text-foreground-muted">Estas informações pertencem à empresa selecionada.</p></div>
      <form className="space-y-4 max-w-xl" onSubmit={async e => {
        e.preventDefault(); setBusy(true); setMessage('');
        try { const result = await saveCompanySettings(name); setFailed(!result.success); setMessage(result.success ? 'Dados da empresa salvos.' : result.error); if (result.success) router.refresh(); }
        catch { setFailed(true); setMessage('Não foi possível salvar. Tente novamente.'); }
        finally { setBusy(false); }
      }}>
        <Input label="Nome da empresa" value={name} onChange={e => setName(e.target.value)} required minLength={2} maxLength={160} disabled={!settings.canManage || busy} />
        <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm text-foreground-muted"><span>Identificador: <strong className="font-medium text-foreground">{settings.organization.slug}</strong></span><span>Plano: <strong className="font-medium text-foreground">{settings.organization.planId}</strong></span></div>
        {settings.canManage && <Button type="submit" isLoading={busy}>Salvar dados da empresa</Button>}
        {message && <p role="status" className={`text-sm ${failed ? 'text-danger' : 'text-success'}`}>{message}</p>}
      </form>
    </section>
    <CompanyServiceCatalog organizationId={settings.organization.id} initial={catalog} canManage={settings.canManage} />
    <section className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-start"><div><h2 className="text-section-title font-semibold">Google Ads e Meta Ads</h2><p className="mt-1 text-sm text-foreground-muted">Abra um cliente para conectar contas, acompanhar campanhas e configurar a origem dos leads.</p></div><ShieldCheck className="h-5 w-5 text-primary shrink-0" aria-hidden="true" /></div>
      {!settings.encryptionReady && <p className="rounded-md bg-warning-subtle p-4 text-sm text-warning">A proteção de credenciais precisa ser configurada no servidor antes de conectar contas.</p>}
      <div className="max-w-md"><Input type="search" label="Buscar cliente" placeholder="Nome do cliente" value={search} onChange={e => setSearch(e.target.value)} /></div>
      <div className="divide-y divide-border rounded-lg border border-border bg-surface">
        {clients.map(client => <Link key={client.id} href={`/clientes/${client.id}?tab=trafego`} className="flex items-center justify-between gap-4 p-4 text-sm transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-primary"><span className="min-w-0 break-words font-medium">{client.companyName}</span><span className="shrink-0 flex items-center gap-2 text-primary">Tráfego pago <ArrowUpRight className="h-4 w-4" /></span></Link>)}
        {!clients.length && <div className="p-6 text-sm text-foreground-muted">{settings.clients.length ? 'Nenhum cliente corresponde à busca.' : <>Nenhum cliente disponível. <Link href="/clientes" className="text-primary underline">Abrir clientes</Link></>}</div>}
      </div>
      <p className="text-caption text-foreground-muted">Cada cliente tem suas próprias credenciais, contas de anúncios e leads. A esteira de atendimento e o cálculo de ROI serão a próxima etapa.</p>
    </section>
  </div>;
}
