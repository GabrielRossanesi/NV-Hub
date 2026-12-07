'use client';

import Link from 'next/link';
import { useState } from 'react';
import { changePortalManagement, getPortalManagement } from '../../app/clientes/portal-management';
import { getStageLabels } from '../../lib/portal-leads';
import { portalModuleKeys, portalModules, portalPermissions, portalStatuses } from '../../lib/portal-policy';
import Button from '../ui/button';
import Input from '../ui/input';
import Select from '../ui/select';
import Textarea from '../ui/textarea';

type View = Extract<Awaited<ReturnType<typeof getPortalManagement>>, { success: true }>['data'];
const date = (value: Date | null) => value ? new Date(value).toISOString().slice(0, 10) : '';
const stamp = (value: Date) => new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const eventLabel: Record<string, string> = {
  ENABLED: 'Portal ativado', DISABLED: 'Portal desativado', INVITE_CREATED: 'Convite gerado', INVITE_RENEWED: 'Convite renovado',
  INVITE_ACCEPTED: 'Convite aceito', ACCESS_REVOKED: 'Acesso revogado', ACCESS_DISABLED: 'Acesso desativado', ACCESS_ENABLED: 'Acesso ativado',
  PERMISSIONS_UPDATED: 'Permissões atualizadas', SERVICE_UPDATED: 'Serviço atualizado', STAGES_UPDATED: 'Etapas atualizadas',
  REPORT_SHARED: 'Relatório disponibilizado', REPORT_ARCHIVED: 'Relatório arquivado', BRAND_UPDATED: 'Identidade visual atualizada',
  VISITED: 'Portal visitado', LEAD_UPDATED: 'Lead atualizado pelo cliente', PUBLICATION_APPROVED: 'Publicação aprovada pelo cliente',
  PUBLICATION_CHANGES: 'Cliente solicitou ajustes', PUBLICATION_COMMENT: 'Comentário do cliente',
  LINK_CREATED: 'Link de publicações gerado', LINK_REVOKED: 'Link de publicações revogado',
};

function PermissionFields({ values = [] }: { values?: string[] }) {
  return <fieldset><legend className="mb-2 text-sm font-semibold">Permissões atribuídas</legend>
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{Object.entries(portalPermissions).map(([value, label]) =>
      <label key={value} className="flex gap-2 text-sm"><input type="checkbox" name="permission" value={value} defaultChecked={values.includes(value)} />{label}</label>)}</div>
  </fieldset>;
}

export default function PortalManagementPanel({ organizationId, clientId }: { organizationId: string; clientId: string }) {
  const [data, setData] = useState<View>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; value: string }>();
  const [invite, setInvite] = useState('');
  const [logo, setLogo] = useState('');
  async function load() {
    const result = await getPortalManagement(organizationId, clientId);
    if (result.success) setData(result.data);
    else setMessage({ ok: false, value: result.error });
  }
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    if (form.get('operation') === 'brand' && logo) form.set('logo', logo);
    setBusy(true); setMessage(undefined); setInvite('');
    try {
      const result = await changePortalManagement(organizationId, clientId, form);
      if (!result.success) { setMessage({ ok: false, value: result.error }); return; }
      if (result.invitePath) setInvite(new URL(result.invitePath, window.location.origin).href);
      setMessage({ ok: !result.deliveryError, value: result.delivered ? 'Convite enviado.' : result.deliveryError ? 'O e-mail falhou. Copie o link ou reenvie o convite.' : result.invitePath ? 'Convite gerado.' : 'Alterações salvas.' });
      await load();
    } catch { setMessage({ ok: false, value: 'Não foi possível concluir. Tente novamente.' }); }
    finally { setBusy(false); }
  }
  return <section className="space-y-4 rounded-lg border border-border bg-surface p-4 sm:p-5" aria-busy={busy}>
    <h2 className="text-section-title font-semibold">Portal do cliente</h2>
    {!data && <Button variant="outline" isLoading={busy} onClick={async () => { setBusy(true); setMessage(undefined); try { await load(); } catch { setMessage({ ok: false, value: 'Não foi possível abrir a gestão do portal.' }); } finally { setBusy(false); } }}>Gerenciar acesso</Button>}
    {message && <p role={message.ok ? 'status' : 'alert'} className={`text-sm ${message.ok ? 'text-success' : 'text-danger'}`}>{message.value}</p>}
    {invite && <div className="flex flex-wrap items-end gap-2"><Input label="Link do convite" value={invite} onFocus={event => event.target.select()} readOnly />
      <Button variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(invite); setMessage({ ok: true, value: 'Link copiado.' }); } catch { setMessage({ ok: false, value: 'Selecione e copie o endereço do convite.' }); } }}>Copiar</Button></div>}
    {data && <>
      <form onSubmit={save} className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="operation" value="enable" /><input type="hidden" name="enabled" value={data.enabled ? '' : 'on'} />
        <p className="text-sm font-medium">{data.enabled ? 'Acesso com conta ativo' : 'Acesso com conta desativado'}</p>
        <Button size="sm" variant="outline" disabled={busy}>{data.enabled ? 'Desativar portal' : 'Ativar portal'}</Button>
      </form>
      <details open className="border-t border-border pt-3"><summary className="cursor-pointer font-semibold">Usuários e convites</summary>
        <div className="mt-3 space-y-3">
          {data.enabled && <form onSubmit={save} className="space-y-3 rounded-md bg-surface-subtle p-3">
            <input type="hidden" name="operation" value="invite" />
            <Input label="E-mail do novo usuário" name="email" type="email" maxLength={254} required />
            <PermissionFields />
            {data.emailConfigured ? <label className="flex gap-2 text-sm"><input type="checkbox" name="deliver" defaultChecked />Enviar por e-mail</label>
              : <p className="text-sm text-foreground-muted">Envio por e-mail indisponível. Gere e copie o link individual.</p>}
            <Button size="sm" disabled={busy}>Convidar usuário</Button>
          </form>}
          {!data.accesses.length && <p className="text-sm text-foreground-muted">Nenhum usuário convidado.</p>}
          {data.accesses.map(access => <details key={access.id} className="rounded-md border border-border p-3">
            <summary className="cursor-pointer break-all text-sm font-semibold">{access.email} <span className="font-normal text-foreground-muted">({portalStatuses[access.status as keyof typeof portalStatuses]})</span></summary>
            <div className="mt-3 space-y-3">
              <p className="text-sm text-foreground-muted">{access.lastAccessAt ? `Último acesso em ${stamp(access.lastAccessAt)}` : 'Sem acesso registrado'}{access.inviteExpiresAt && ` · convite até ${stamp(access.inviteExpiresAt)}`}</p>
              {access.status !== 'revoked' && <form key={access.permissions.join(':')} onSubmit={save} className="space-y-3">
                <input type="hidden" name="operation" value="access" /><input type="hidden" name="id" value={access.id} />
                <PermissionFields values={access.permissions} />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={busy}>Salvar permissões</Button>
                  {access.status === 'active' && <Button size="sm" variant="outline" name="status" value="disabled" disabled={busy}>Desativar acesso</Button>}
                  {access.status === 'disabled' && <Button size="sm" variant="outline" name="status" value="active" disabled={busy}>Reativar acesso</Button>}
                  <Button size="sm" variant="outline" name="status" value="revoked" disabled={busy}>Revogar acesso</Button>
                </div>
              </form>}
              {access.status === 'pending' && data.enabled && <form onSubmit={save} className="flex flex-wrap gap-2">
                <input type="hidden" name="operation" value="invite" /><input type="hidden" name="email" value={access.email} />
                <Button size="sm" variant="outline" disabled={busy}>{data.emailConfigured ? 'Renovar link' : 'Gerar novo link'}</Button>
                {data.emailConfigured && <Button size="sm" variant="outline" disabled={busy} name="deliver" value="on">Reenviar e-mail</Button>}
              </form>}
              {access.status === 'active' && <Link href={`/clientes/${encodeURIComponent(clientId)}/portal-previa/${encodeURIComponent(access.id)}`} className="text-sm font-semibold text-primary hover:underline">Prévia com estas permissões</Link>}
            </div>
          </details>)}
        </div>
      </details>
      <details className="border-t border-border pt-3"><summary className="cursor-pointer font-semibold">Serviços e módulos</summary><div className="mt-3 space-y-3">
        {!data.services.length && <p className="text-sm text-foreground-muted">Vincule os serviços contratados no cadastro do cliente.</p>}
        {data.services.map(service => <form key={`${service.serviceId}:${service.portalModule}:${date(service.startsOn)}:${date(service.endsOn)}:${service.portalPaused}`} onSubmit={save} className="space-y-2 rounded-md border border-border p-3">
          <p className="text-sm font-semibold">{service.service.name}</p><input type="hidden" name="operation" value="service" /><input type="hidden" name="id" value={service.serviceId} />
          <div className="grid gap-2 sm:grid-cols-3"><Select label="Módulo do portal" name="module" defaultValue={service.portalModule ?? ''} placeholder="Apenas o serviço" options={portalModuleKeys.map(value => ({ value, label: portalModules[value] }))} />
            <Input label="Início" type="date" name="startsOn" defaultValue={date(service.startsOn)} /><Input label="Encerramento" type="date" name="endsOn" defaultValue={date(service.endsOn)} /></div>
          <Input label="Endereço HTTPS (para sites e páginas)" name="url" type="url" maxLength={2048} defaultValue={service.portalUrl ?? ''} />
          <label className="flex gap-2 text-sm"><input type="checkbox" name="paused" defaultChecked={service.portalPaused} />Pausar exposição do serviço</label>
          <Button size="sm" variant="outline" disabled={busy}>Salvar serviço</Button>
        </form>)}
      </div></details>
      <details className="border-t border-border pt-3"><summary className="cursor-pointer font-semibold">Contas de anúncios</summary>
        <ul className="mt-2 space-y-1 text-sm">{data.ads.map(ad => <li key={ad.id}>{ad.accountName || (ad.provider === 'meta' ? 'Meta Ads' : 'Google Ads')} · {ad.failed ? 'Falha na sincronização' : ad.lastSyncAt ? `Atualizada em ${stamp(ad.lastSyncAt)}` : 'Aguardando sincronização'}</li>)}</ul>
        {!data.ads.length && <p className="mt-2 text-sm text-foreground-muted">Nenhuma conta vinculada.</p>}
        <Link className="mt-2 inline-block text-sm text-primary hover:underline" href={`/clientes/${encodeURIComponent(clientId)}?tab=trafego`}>Gerenciar em Tráfego pago</Link>
      </details>
      <details className="border-t border-border pt-3"><summary className="cursor-pointer font-semibold">Etapas de atendimento</summary>
        <form onSubmit={save} className="mt-3 space-y-3"><input type="hidden" name="operation" value="stages" />
          <div className="grid gap-2 sm:grid-cols-3">{Object.entries(getStageLabels(data.stages)).map(([id, name]) => <Input key={id} label={name} name={id} maxLength={60} defaultValue={name} />)}</div>
          <Button size="sm" disabled={busy} variant="outline">Salvar etapas</Button>
        </form>
      </details>
      <details className="border-t border-border pt-3"><summary className="cursor-pointer font-semibold">Relatórios compartilhados</summary>
        <form onSubmit={save} className="mt-3 space-y-3"><input type="hidden" name="operation" value="report" />
          <Input label="Título" name="title" maxLength={120} required /><div className="grid gap-2 sm:grid-cols-2"><Input label="Início do período" name="start" type="date" required /><Input label="Fim do período" name="end" type="date" required /></div>
          <Textarea label="Análise e recomendações" name="body" maxLength={12000} rows={5} required />
          <fieldset><legend className="mb-2 text-sm">Serviços do relatório</legend><div className="flex flex-wrap gap-3">{portalModuleKeys.filter(value => value !== 'reports').map(value => <label className="flex gap-1 text-sm" key={value}><input type="checkbox" name="module" value={value} />{portalModules[value]}</label>)}</div></fieldset>
          <Button size="sm" disabled={busy}>Disponibilizar relatório</Button>
        </form>
        <ul className="mt-3 divide-y divide-border">{data.reports.map(report => <li className="py-2" key={report.id}><form onSubmit={save} className="flex justify-between gap-3"><input type="hidden" name="operation" value="archiveReport" /><input type="hidden" name="id" value={report.id} /><span className="text-sm">{report.title}</span><Button size="sm" variant="outline" disabled={busy}>Arquivar</Button></form></li>)}</ul>
      </details>
      <details className="border-t border-border pt-3"><summary className="cursor-pointer font-semibold">Identidade visual da empresa</summary>
        <form onSubmit={save} className="mt-3 space-y-3"><input type="hidden" name="operation" value="brand" />
          <p className="text-sm text-foreground-muted">Esta identidade é aplicada aos portais dos seus clientes.</p>
          <div className="grid gap-2 sm:grid-cols-2"><Input label="Nome comercial" name="name" maxLength={120} defaultValue={data.brand?.name ?? ''} /><Input label="Informações de contato" name="contact" defaultValue={data.brand?.contact ?? ''} maxLength={160} />
            <Input label="Cor principal" name="primary" placeholder="#5C3EA3" pattern="#[0-9a-fA-F]{6}" defaultValue={data.brand?.primary ?? ''} /><Input label="Cor secundária" name="secondary" placeholder="#DDD3F1" pattern="#[0-9a-fA-F]{6}" defaultValue={data.brand?.secondary ?? ''} /></div>
          <label className="block text-sm">Logotipo (JPG, PNG ou WebP)<input type="file" className="mt-1 block w-full" accept="image/jpeg,image/png,image/webp" onChange={event => {
            setLogo(''); const file = event.target.files?.[0]; if (!file) return;
            if (file.size > 262144) { setMessage({ ok: false, value: 'Selecione um logotipo de até 256 KB.' }); event.target.value = ''; return; }
            const reader = new FileReader(); reader.onload = () => setLogo(String(reader.result)); reader.readAsDataURL(file);
          }} /></label>
          <label className="flex gap-2 text-sm"><input type="checkbox" name="removeLogo" />Remover logotipo personalizado</label>
          <label className="flex gap-2 text-sm"><input type="checkbox" name="signature" defaultChecked={data.brand?.showSignature ?? true} />Exibir assinatura NV Hub</label>
          <Button size="sm" variant="outline" disabled={busy}>Salvar identidade</Button>
        </form>
      </details>
      <details className="border-t border-border pt-3"><summary className="cursor-pointer font-semibold">Atividade do portal</summary>
        {data.events.length ? <ul className="mt-2 divide-y divide-border text-sm">{data.events.map(event => <li key={event.id} className="py-2">{eventLabel[event.action.replace('CLIENT_PORTAL_', '')] ?? 'Atividade do portal'} · {stamp(event.createdAt)}</li>)}</ul> : <p className="mt-2 text-sm text-foreground-muted">Nenhuma atividade registrada.</p>}
      </details>
    </>}
  </section>;
}
