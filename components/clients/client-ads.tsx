'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Link2, RefreshCw, Plus, ArrowUpRight, ShieldCheck, Copy, Megaphone } from 'lucide-react';
import Button from '../ui/button';
import Input from '../ui/input';
import Select from '../ui/select';
import Modal from '../ui/modal';
import { getClientAds, connectAdAccount, syncAdAccount, disconnectAdAccount, manageLeadIntake, updateAdBudget } from '../../app/clientes/ads-actions';
import type { AdConnectionView, AdCredentials, AdProvider, ClientAdsView } from '../../lib/ads-types';
import { isActiveCampaign as active, totals } from '../../lib/ads-validation';
import { leadQueueForClient } from '../../lib/lead-follow-up';

const platform = { google: 'Google Ads', meta: 'Meta Ads' };
const money = (value: number | null, currency = 'BRL') => value === null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value);
const count = (value: number) => value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const date = (value: string) => value.split('-').reverse().join('/');
const statusLabel = (status: string) => ({ ACTIVE: 'Ativa', ENABLED: 'Ativa', PAUSED: 'Pausada', ARCHIVED: 'Arquivada', DELETED: 'Excluída', REMOVED: 'Removida', UNKNOWN: 'Não informado', IN_PROCESS: 'Em processamento', WITH_ISSUES: 'Com problemas', CAMPAIGN_PAUSED: 'Pausada' }[status] || status);

export default function ClientAds({ clientId, databaseMode, onAccountsChange }: { clientId: string; databaseMode: boolean; onAccountsChange?: () => void }) {
  const [data, setData] = useState<ClientAdsView | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState<AdProvider | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [origin, setOrigin] = useState('');
  const live = useRef(true);
  const reload = useCallback(async () => {
    const result = await getClientAds(clientId);
    if (!live.current) return;
    if (result.success) { setData(result.data); setError(''); }
    else setError(result.error);
  }, [clientId]);
  useEffect(() => {
    live.current = true;
    Promise.resolve().then(() => { if (live.current) setOrigin(window.location.origin); });
    if (databaseMode) void Promise.resolve().then(reload).catch(() => { if (live.current) setError('Não foi possível carregar o tráfego pago.'); });
    return () => { live.current = false; };
  }, [reload, databaseMode]);
  const run = async (operation: () => Promise<{ success: boolean; error?: string }>, success: string, accountsChanged = false) => {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await operation();
      if (!live.current) return;
      if (accountsChanged) onAccountsChange?.();
      if (!result.success) {
        if (accountsChanged) await reload();
        if (live.current) setError(result.error || 'Não foi possível concluir.');
        return;
      }
      setMessage(success);
      await reload();
    } catch { if (live.current) setError('A conexão foi interrompida. Atualize os dados e tente novamente.'); }
    finally { if (live.current) setBusy(false); }
  };
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setMessage('Copiado.'); }
    catch { setError('Não foi possível copiar. Selecione e copie o texto manualmente.'); }
  };
  if (!databaseMode) return <div className="rounded-lg border border-border p-6 text-sm text-foreground-muted">As integrações de anúncios usam o ambiente conectado ao banco. A demonstração não envia credenciais às plataformas.</div>;
  if (!data) return <div className="space-y-3 py-6" aria-live="polite">{error ? <><p role="alert" className="text-sm text-danger">{error}</p><Button variant="outline" onClick={() => void run(async () => { await reload(); return { success: true }; }, '')}>Tentar novamente</Button></> : <p className="text-sm text-foreground-muted">Carregando contas e campanhas…</p>}</div>;
  return <div className="space-y-6">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div><h2 className="text-section-title font-semibold">Tráfego pago</h2><p className="mt-1 max-w-2xl text-sm text-foreground-muted">Campanhas, investimento e origem dos leads deste cliente. Métricas dos últimos 30 dias completos, no fuso de cada conta.</p></div>
      {data.canManage && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy || !data.encryptionReady} onClick={() => setConnecting('google')}><Plus className="mr-1.5 h-4 w-4" /> Google Ads</Button><Button size="sm" disabled={busy || !data.encryptionReady} onClick={() => setConnecting('meta')}><Plus className="mr-1.5 h-4 w-4" /> Meta Ads</Button></div>}
    </div>
    <div aria-live="polite" className="space-y-2">
      {error && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error}</p>}
      {message && <p role="status" className="text-sm text-success">{message}</p>}
      {!data.encryptionReady && <p className="rounded-md bg-warning-subtle p-3 text-sm text-warning">A chave de proteção das integrações precisa ser configurada no servidor para conectar contas.</p>}
    </div>
    {!data.connections.length && <div className="rounded-lg border border-border bg-surface p-6 sm:p-8">
      <Megaphone className="mb-4 h-6 w-6 text-primary" /><h3 className="font-semibold">Conecte a primeira conta deste cliente</h3>
      <p className="mt-2 max-w-xl text-sm text-foreground-muted">Escolha Google Ads ou Meta Ads, siga as instruções para obter as credenciais e teste o acesso. As campanhas aparecem após a primeira consulta.</p>
      {!data.canManage && <p className="mt-3 text-sm text-foreground-muted">Peça a um administrador da empresa para conectar uma conta.</p>}
    </div>}
    {data.connections.map(connection => <Account key={connection.id} connection={connection} canManage={data.canManage} busy={busy}
      onSync={() => run(() => syncAdAccount(clientId, connection.id), 'Campanhas atualizadas.', true)}
      onBudget={value => run(() => updateAdBudget(clientId, connection.id, value), 'Orçamento salvo.', true)}
      onDisconnect={() => {
        if (window.confirm(`Desconectar ${platform[connection.provider]} · ${connection.accountId}? As credenciais e o relatório desta conta serão removidos. Os leads capturados serão mantidos.`)) void run(() => disconnectAdAccount(clientId, connection.id), 'Conta desconectada.', true);
      }} />)}
    <section className="space-y-4 border-t border-border pt-6">
      <div className="flex items-start justify-between gap-4"><div><h3 className="text-section-title font-semibold flex items-center gap-2"><Link2 className="h-4 w-4 text-primary" /> Origem dos leads</h3><p className="mt-1 text-sm text-foreground-muted">Conecte o formulário do site para registrar o contato e os parâmetros da campanha.</p></div><span className={`shrink-0 text-caption ${data.intakeEnabled ? 'text-success' : 'text-foreground-muted'}`}>{data.intakeEnabled ? 'Captura habilitada' : 'Não configurada'}</span></div>
      <div className="grid gap-6 lg:grid-cols-2">
        <TrackingLink onCopy={copy} />
        <div className="space-y-3 min-w-0 rounded-lg border border-border bg-surface p-5">
          <h4 className="font-medium text-sm">2. Enviar os contatos ao Hub</h4><p className="text-sm text-foreground-muted">O servidor do formulário envia o lead com a chave deste cliente. Guarde a chave apenas no servidor do site.</p>
          <p className="text-caption text-foreground-muted">A conexão com Ads consulta métricas. Formulários nativos do Google/Meta e conversas do WhatsApp ainda não são importados automaticamente.</p>
          {data.canManage && <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => {
              if (data.intakeEnabled && !window.confirm('Gerar uma nova chave invalida a anterior. Atualize a integração do formulário após a troca.')) return;
              void run(async () => { const result = await manageLeadIntake(clientId, true); if (result.success && live.current) setKey(result.key); return result; }, 'Chave gerada. Copie agora; ela só será exibida nesta sessão.');
            }}>{data.intakeEnabled ? 'Gerar nova chave' : 'Habilitar captura'}</Button>
            {data.intakeEnabled && <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
              if (window.confirm('Desativar o recebimento de novos leads? Os contatos recebidos serão mantidos.')) void run(async () => { const result = await manageLeadIntake(clientId, false); if (result.success) setKey(null); return result; }, 'Captura desativada.');
            }}>Desativar captura</Button>}
          </div>}
          {key && <div className="space-y-3"><Input label="Chave de captura · copie e guarde agora" readOnly value={key} /><Button size="sm" variant="outline" onClick={() => void copy(key)}><Copy className="mr-2 h-3.5 w-3.5" /> Copiar chave</Button><Button size="sm" variant="ghost" onClick={() => setKey(null)}>Ocultar chave</Button></div>}
          <details className="text-sm"><summary className="cursor-pointer text-primary py-1">Instruções para conectar o formulário</summary><div className="space-y-3 mt-3 text-foreground-muted"><p>Envie JSON por POST para:</p><code className="block break-all text-caption">{origin}/api/leads/capture</code><p>Headers: <code>Content-Type: application/json</code> e <code>Authorization: Bearer SUA_CHAVE</code>.</p><pre className="max-w-full overflow-x-auto rounded-md bg-surface-subtle p-3 text-caption">{JSON.stringify({ externalId: 'id-unico-do-formulario', name: 'Nome do contato', email: 'contato@exemplo.com', utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'campanha', campaignId: 'id-da-campanha', gclid: 'identificador-do-clique' }, null, 2)}</pre><p>Encaminhe também phone, utm_content, utm_term e fbclid, quando disponíveis. Reenvios com o mesmo externalId não criam duplicatas.</p></div></details>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3"><h4 className="text-sm font-semibold">Leads capturados <span className="text-foreground-muted font-normal">({data.leadCount})</span></h4>
        <div className="flex flex-wrap items-center gap-3"><Link href={leadQueueForClient(clientId)} className="inline-flex items-center gap-1 rounded text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary">Abrir atendimento <ArrowUpRight className="size-4" aria-hidden="true" /></Link>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => { await reload(); return { success: true }; }, '')}><RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Atualizar lista</Button></div></div>
      {data.leads.length ? <div className="overflow-x-auto rounded-lg border border-border bg-surface"><table className="w-full text-sm"><thead className="bg-surface-subtle text-left text-caption text-foreground-muted"><tr><th className="p-3 font-medium">Contato</th><th className="p-3 font-medium">Origem</th><th className="p-3 font-medium">Campanha</th><th className="p-3 font-medium">Recebido em</th></tr></thead><tbody className="divide-y divide-border">{data.leads.map(lead => <tr key={lead.id}><td className="p-3"><span className="block font-medium">{lead.name}</span><span className="text-caption text-foreground-muted break-all">{lead.email || lead.phone}</span></td><td className="p-3">{lead.source || (lead.gclid ? 'Google (ID de clique)' : lead.fbclid ? 'Meta (ID de clique)' : 'Não informada')}<span className="block text-caption text-foreground-muted">{lead.medium}</span></td><td className="p-3">{lead.campaign || 'Não informada'}<span className="block text-caption text-foreground-muted">{lead.campaignId}</span></td><td className="p-3 whitespace-nowrap text-caption">{new Date(lead.createdAt).toLocaleString('pt-BR')}</td></tr>)}</tbody></table></div> : <p className="py-4 text-sm text-foreground-muted">Nenhum contato recebido. Configure o envio pelo formulário e use os links rastreados nas campanhas.</p>}
      {data.leadCount > 50 && <p className="text-caption text-foreground-muted">Exibindo os 50 contatos mais recentes.</p>}
    </section>
    <p className="border-t border-border pt-4 text-caption text-foreground-muted">Conversões das plataformas e contatos capturados são medidas diferentes.</p>
    <Modal isOpen={!!connecting} onClose={() => { if (!busy) setConnecting(null); }} title={connecting ? `Conectar ${platform[connecting]}` : 'Conectar conta'} description="As credenciais são protegidas no servidor e não voltam a ser exibidas." size="lg">
      {connecting && <ConnectForm key={connecting} provider={connecting} busy={busy} onSubmit={async (accountId, credentials) => {
        await run(async () => { const result = await connectAdAccount(clientId, { provider: connecting, accountId, credentials }); if (result.success && live.current) setConnecting(null); return result; }, 'Conta validada e campanhas sincronizadas.', true);
      }} error={error} />}
    </Modal>
  </div>;
}

function Account({ connection: c, canManage, busy, onSync, onDisconnect, onBudget }: { connection: AdConnectionView; canManage: boolean; busy: boolean; onSync: () => Promise<void>; onDisconnect: () => void; onBudget: (value: number | null) => Promise<void> }) {
  const [onlyActive, setOnlyActive] = useState(false);
  const [budget, setBudget] = useState(c.budget?.toString() || '');
  const sum = totals(c.campaigns);
  const campaigns = onlyActive ? c.campaigns.filter(item => active(item.status)) : c.campaigns;
  const currency = c.currency || 'BRL';
  return <section className="rounded-lg border border-border bg-surface overflow-hidden">
    <div className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:justify-between sm:items-start"><div className="min-w-0"><p className="text-caption text-primary font-semibold">{platform[c.provider]} · {c.accountId}</p><h3 className="mt-1 font-semibold break-words">{c.accountName || c.accountId}</h3><p className="mt-1 text-caption text-foreground-muted">{c.periodStart && c.periodEnd ? `${date(c.periodStart)} a ${date(c.periodEnd)} · ${currency} · ${c.timezone}` : 'Aguardando primeira sincronização'}</p><p className="mt-1 text-caption text-foreground-muted">{c.lastSyncAt ? `Atualizado em ${new Date(c.lastSyncAt).toLocaleString('pt-BR')}` : 'Sem consulta concluída'}</p></div>{canManage && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => void onSync()}><RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${busy ? 'animate-spin motion-reduce:animate-none' : ''}`} /> Sincronizar</Button><Button size="sm" variant="ghost" disabled={busy} onClick={onDisconnect}>Desconectar</Button></div>}</div>
    {c.lastError && <p className="m-5 rounded-md bg-warning-subtle p-3 text-sm text-warning">{c.lastError} Os dados abaixo são da última consulta concluída.</p>}
    <dl className="grid grid-cols-2 gap-x-6 gap-y-5 p-5 sm:grid-cols-3 xl:grid-cols-6">{[
      ['Investimento', money(sum.spend, currency)], ['Cliques', count(sum.clicks)], ['CPC médio', money(sum.cpc, currency)],
      ['Impressões', count(sum.impressions)], ['CTR', sum.ctr === null ? '—' : `${count(sum.ctr)}%`], [c.provider === 'google' ? 'Conversões Google' : 'Leads na Meta', count(sum.conversions)],
    ].map(([label, value]) => <div key={label}><dt className="text-caption text-foreground-muted">{label}</dt><dd className="mt-1 text-lg sm:text-metric font-semibold tabular-nums break-words">{value}</dd></div>)}</dl>
    <div className="mx-5 mb-5 space-y-3 border-t border-border pt-4"><div className="flex flex-wrap gap-x-8 gap-y-3 text-sm"><span>CPM: <strong className="tabular-nums font-medium">{money(sum.cpm, currency)}</strong></span><span>{c.provider === 'google' ? 'Custo por conversão' : 'Custo por lead Meta'}: <strong className="tabular-nums font-medium">{money(sum.cpl, currency)}</strong></span><span>Saldo do orçamento: <strong className={`tabular-nums font-medium ${c.budget !== null && c.budget < sum.spend ? 'text-danger' : ''}`}>{c.budget === null ? 'Não definido' : money(c.budget - sum.spend, currency)}</strong></span></div>
      <p className="text-caption text-foreground-muted">Saldo do orçamento = valor planejado manualmente menos o investimento nos 30 dias do relatório. Não representa crédito na plataforma.</p>
      {c.provider === 'meta' && <p className="text-caption text-foreground-muted">Valor a pagar na Meta: <strong>{money(c.amountDue, currency)}</strong>. Consultado no momento da sincronização; não é saldo disponível.</p>}
      {c.provider === 'google' && <p className="text-caption text-foreground-muted">Crédito/saldo de faturamento do Google: não disponível nesta integração.</p>}
      {canManage && <form className="flex max-w-md flex-col gap-2 sm:flex-row sm:items-end" onSubmit={e => { e.preventDefault(); void onBudget(budget === '' ? null : Number(budget)); }}><Input label={`Orçamento planejado para o período (${currency})`} type="number" min={0} step="0.01" value={budget} onChange={e => setBudget(e.target.value)} disabled={busy} placeholder="Opcional" /><Button size="md" variant="outline" disabled={busy} type="submit">Salvar</Button></form>}
    </div>
    <div className="flex flex-wrap justify-between gap-3 border-t border-border px-5 py-3"><h4 className="text-sm font-medium">Campanhas <span className="font-normal text-foreground-muted">({campaigns.length})</span></h4><label className="flex items-center gap-2 text-caption text-foreground-muted cursor-pointer"><input type="checkbox" checked={onlyActive} onChange={e => setOnlyActive(e.target.checked)} className="accent-primary" /> Somente ativas</label></div>
    {campaigns.length ? <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="bg-surface-subtle text-caption text-foreground-muted"><tr>{['Campanha', 'Status', 'Investimento', 'Cliques', 'CPC', 'Impressões', 'Conversões'].map(label => <th key={label} className={`px-5 py-3 font-medium whitespace-nowrap ${['Campanha', 'Status'].includes(label) ? 'text-left' : 'text-right'}`}>{label}</th>)}</tr></thead><tbody className="divide-y divide-border">{campaigns.map(campaign => <tr key={campaign.externalId} className="hover:bg-surface-subtle transition-colors"><td className="px-5 py-3 min-w-48"><span className="font-medium">{campaign.name}</span><span className="block text-caption text-foreground-muted">{campaign.externalId}</span></td><td className={`px-5 py-3 whitespace-nowrap text-caption ${active(campaign.status) ? 'text-success' : 'text-foreground-muted'}`}>{statusLabel(campaign.status)}</td><td className="px-5 py-3 text-right whitespace-nowrap tabular-nums">{money(campaign.spend, currency)}</td><td className="px-5 py-3 text-right tabular-nums">{count(campaign.clicks)}</td><td className="px-5 py-3 text-right whitespace-nowrap tabular-nums">{money(campaign.clicks ? campaign.spend / campaign.clicks : null, currency)}</td><td className="px-5 py-3 text-right tabular-nums">{count(campaign.impressions)}</td><td className="px-5 py-3 text-right tabular-nums">{count(campaign.conversions)}</td></tr>)}</tbody></table></div> : <p className="px-5 pb-5 text-sm text-foreground-muted">{onlyActive ? 'Nenhuma campanha ativa nesta conta.' : 'Nenhuma campanha retornada para este período.'}</p>}
  </section>;
}

function ConnectForm({ provider, busy, onSubmit, error }: { provider: AdProvider; busy: boolean; onSubmit: (id: string, credentials: AdCredentials) => Promise<void>; error: string }) {
  const [accountId, setAccountId] = useState('');
  const [credentials, setCredentials] = useState<AdCredentials>({});
  const fields: { key: keyof AdCredentials; label: string; optional?: boolean }[] = provider === 'meta' ? [{ key: 'accessToken', label: 'Token de acesso com ads_read' }] : [
    { key: 'clientId', label: 'OAuth Client ID' }, { key: 'clientSecret', label: 'OAuth Client Secret' },
    { key: 'refreshToken', label: 'OAuth Refresh Token' }, { key: 'developerToken', label: 'Developer Token' }, { key: 'loginCustomerId', label: 'ID da conta gerenciadora (MCC)', optional: true },
  ];
  return <form className="space-y-5" onSubmit={e => { e.preventDefault(); void onSubmit(accountId, credentials); }}>
    <div className="rounded-md bg-surface-subtle p-4 space-y-3 text-sm"><h3 className="font-semibold">Como obter o acesso</h3>{provider === 'meta' ? <ol className="list-decimal pl-5 space-y-2 text-foreground-muted"><li>Crie um aplicativo no Meta for Developers e adicione a Marketing API.</li><li>No portfólio empresarial, autorize um usuário do sistema para a conta do cliente e gere um token com permissão <code>ads_read</code>.</li><li>Copie o ID da conta de anúncios no Gerenciador de Anúncios e preencha abaixo. Para contas de terceiros, verifique as exigências de acesso avançado e revisão do aplicativo.</li></ol> : <ol className="list-decimal pl-5 space-y-2 text-foreground-muted"><li>Ative a Google Ads API no Google Cloud e crie as credenciais OAuth.</li><li>Obtenha um Developer Token na conta gerenciadora, com acesso ao tipo de conta consultada.</li><li>Autorize o acesso à conta do cliente com o escopo <code>https://www.googleapis.com/auth/adwords</code> e gere um Refresh Token com acesso offline.</li><li>Informe o ID da conta do cliente. Se o acesso passar por uma MCC, preencha também o ID da gerenciadora.</li></ol>}
      <a href={provider === 'meta' ? 'https://developers.facebook.com/documentation/ads-commerce/marketing-api/get-started/authorization' : 'https://developers.google.com/google-ads/api/docs/oauth/overview'} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline">Abrir instruções oficiais <ArrowUpRight className="h-3 w-3" /></a>
    </div>
    <fieldset disabled={busy} className="space-y-4"><Input label={provider === 'meta' ? 'ID da conta de anúncios (com ou sem act_)' : 'ID da conta do cliente (10 dígitos)'} value={accountId} onChange={e => setAccountId(e.target.value)} required maxLength={34} autoComplete="off" />
      <div className="grid gap-4 sm:grid-cols-2">{fields.map(field => <Input key={field.key} label={`${field.label}${field.optional ? ' · opcional' : ''}`} type={field.key === 'loginCustomerId' || field.key === 'clientId' ? 'text' : 'password'} autoComplete="new-password" required={!field.optional} maxLength={8192} value={credentials[field.key] || ''} onChange={e => setCredentials(previous => ({ ...previous, [field.key]: e.target.value }))} />)}</div>
    </fieldset>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><p className="flex items-center gap-2 text-caption text-foreground-muted"><ShieldCheck className="h-4 w-4 shrink-0" /> A conexão só é salva após validar o acesso.</p><Button type="submit" isLoading={busy}>Testar e conectar</Button></div>
  </form>;
}

function TrackingLink({ onCopy }: { onCopy: (value: string) => Promise<void> }) {
  const [url, setUrl] = useState('');
  const [provider, setProvider] = useState<AdProvider>('google');
  const [campaign, setCampaign] = useState('');
  const [generated, setGenerated] = useState('');
  const [error, setError] = useState('');
  return <form className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-5" onSubmit={e => {
    e.preventDefault(); setError(''); setGenerated('');
    try { const target = new URL(url); if (!['https:', 'http:'].includes(target.protocol) || target.username || target.password) throw new Error();
      target.searchParams.set('utm_source', provider === 'google' ? 'google' : 'meta'); target.searchParams.set('utm_medium', 'cpc');
      target.searchParams.set('utm_campaign', campaign); target.searchParams.set('campaignId', provider === 'google' ? '{campaignid}' : '{{campaign.id}}');
      // Ad platforms must receive their raw dynamic substitution tokens.
      setGenerated(target.toString().replace(/%7B/gi, '{').replace(/%7D/gi, '}'));
    } catch { setError('Informe um endereço http ou https válido, sem credenciais.'); }
  }}><h4 className="font-medium text-sm">1. Identificar a campanha no link</h4><Input label="Endereço de destino" type="url" required value={url} onChange={e => { setUrl(e.target.value); setGenerated(''); }} placeholder="https://site-do-cliente.com.br/contato" maxLength={2048} /><Select label="Plataforma" options={[{ value: 'google', label: 'Google Ads' }, { value: 'meta', label: 'Meta Ads' }]} value={provider} onChange={e => { setProvider(e.target.value as AdProvider); setGenerated(''); }} /><Input label="Nome da campanha (UTM)" required maxLength={300} value={campaign} onChange={e => { setCampaign(e.target.value); setGenerated(''); }} placeholder="captacao-dezembro" /><Button size="sm" variant="outline" type="submit">Gerar link rastreado</Button>{error && <p role="alert" className="text-sm text-danger">{error}</p>}{generated && <div className="space-y-2"><label className="block text-caption text-foreground-muted" htmlFor="tracked-campaign-link">Link para a campanha</label><textarea id="tracked-campaign-link" className="w-full resize-y rounded-md border border-border bg-surface-subtle p-3 text-caption break-all focus-visible:outline-primary" rows={3} readOnly value={generated} /><Button size="sm" variant="ghost" type="button" onClick={() => void onCopy(generated)}><Copy className="h-3.5 w-3.5 mr-1.5" /> Copiar link</Button></div>}<p className="text-caption text-foreground-muted">O ID da campanha é preenchido pela plataforma no clique. Preserve as UTMs no formulário e habilite a marcação automática para receber gclid/fbclid quando disponíveis.</p></form>;
}
