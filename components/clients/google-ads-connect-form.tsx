'use client';

import Image from 'next/image';
import { ChevronDown, UserRound } from 'lucide-react';
import AdsConnectWizard, { AdsHelpLink, AdsSetupGuide, type AdsConnectFormProps, type AdsConnectValues } from './ads-connect-wizard';

const adsAccounts = 'https://ads.google.com/nav/selectaccount';
const cloudClients = 'https://console.cloud.google.com/auth/clients';
const scope = 'https://www.googleapis.com/auth/adwords';
const playground = 'https://developers.google.com/oauthplayground';
const accountIdHelp = 'https://support.google.com/google-ads/answer/1704344?hl=pt-BR';
const oauthCaptureSource = 'https://codelabs.developers.google.com/ge-gws-agents';
const tokenCaptureSource = 'https://codelabs.developers.google.com/generate_creatives_google_ads';

const fields = [
  {
    key: 'accountId', label: 'ID da conta de anúncios do cliente', kind: 'account',
    shortLabel: 'Cliente', title: 'Localize o ID do cliente',
    href: adsAccounts, linkLabel: 'Abrir contas do Google Ads',
    hint: 'Selecione a conta do cliente e clique na foto de perfil no canto superior direito. Copie os 10 dígitos abaixo do nome da conta.',
  },
  {
    key: 'loginCustomerId', label: 'ID da conta gerenciadora (MCC)', kind: 'account', optional: true,
    shortLabel: 'MCC', title: 'Informe a gerenciadora, se usar uma',
    href: adsAccounts, linkLabel: 'Selecionar a gerenciadora no Google Ads',
    hint: 'Se você acessa o cliente por uma MCC, abra a gerenciadora e clique na seta ao lado do nome, no canto superior esquerdo. Copie o ID da gerenciadora.',
  },
  {
    key: 'clientId', label: 'OAuth Client ID', kind: 'client',
    shortLabel: 'Client ID', title: 'Copie o ID do cliente OAuth',
    screenshot: { file: 'oauth-client-id', height: 136, alt: 'Linha Client ID na janela OAuth client created', source: oauthCaptureSource },
    href: cloudClients, linkLabel: 'Abrir Clientes no Google Cloud',
    hint: 'Selecione o projeto da Google Ads API, abra o cliente OAuth e copie o ID do cliente completo.',
  },
  {
    key: 'clientSecret', label: 'OAuth Client Secret', kind: 'secret',
    shortLabel: 'Segredo', title: 'Copie o segredo do cliente OAuth',
    screenshot: { file: 'oauth-client-secret', height: 120, alt: 'Linha Client secret na janela OAuth client created', source: oauthCaptureSource },
    href: cloudClients, linkLabel: 'Abrir a credencial no Google Cloud',
    hint: 'Use o segredo do mesmo cliente OAuth, exibido na criação ou salvo como client_secret no JSON baixado. Se perdeu o valor, adicione um novo segredo nessa credencial.',
  },
  {
    key: 'refreshToken', label: 'OAuth Refresh Token', kind: 'secret',
    shortLabel: 'Token', title: 'Gere o token de atualização',
    screenshot: { file: 'oauth-refresh-token', height: 133, alt: 'Botão Exchange authorization code for tokens e campo Refresh token no Step 2 do Playground', source: tokenCaptureSource },
    href: playground, linkLabel: 'Abrir OAuth 2.0 Playground',
    hint: 'Siga a autorização em Configuração inicial. No Step 2, troque o código de autorização pelos tokens e copie o valor de Refresh token.',
  },
] as const;

type Field = (typeof fields)[number];
function fieldError(field: Field, value: string, values: AdsConnectValues) {
  if (field.kind === 'account') {
    if (!/^(?:\d{10}|\d{3}-\d{3}-\d{4})$/.test(value)) return 'Informe 10 dígitos, com ou sem hífens.';
    if (field.key === 'loginCustomerId' && value.replaceAll('-', '') === values.accountId?.trim().replaceAll('-', '')) {
      return 'Informe o ID da gerenciadora, diferente do ID da conta do cliente.';
    }
  }
  if (field.kind === 'client' && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(value)) {
    return 'Copie o Client ID completo, terminado em .apps.googleusercontent.com.';
  }
}

function GoogleAdsSetupGuide() {
  return <AdsSetupGuide title="Configuração inicial no Google Cloud e Playground"
    footer={<AdsHelpLink href="https://developers.google.com/google-ads/api/docs/oauth/single-user-authentication">Guia oficial de autorização</AdsHelpLink>}>
      <li>
        <strong className="text-foreground">Ative a Google Ads API.</strong>{' '}
        Abra a <AdsHelpLink href="https://console.cloud.google.com/apis/api/googleads.googleapis.com/overview">Visão geral da API no Google Cloud</AdsHelpLink> e selecione o projeto que vai usar. Para consultar uma conta real, solicite acesso Explorer nessa tela se o nível atual for Test.
      </li>
      <li>
        <strong className="text-foreground">Crie as credenciais OAuth.</strong>{' '}
        No mesmo projeto, abra <AdsHelpLink href={cloudClients}>Google Auth Platform › Clientes</AdsHelpLink>. Configure a tela de consentimento e adicione a permissão <code className="break-all">{scope}</code> em <strong>Acesso a dados</strong>. Se o app for externo e estiver em teste, adicione em <strong>Público-alvo</strong> o e-mail que vai autorizar o acesso.
        <p className="mt-2">Em <strong>Clientes</strong>, escolha <strong>Criar cliente</strong> e selecione <strong>Aplicativo da Web</strong>. Em <strong>URIs de redirecionamento autorizados</strong>, adicione <code className="break-all">{playground}</code>. Copie o ID e guarde o segredo exibido na criação.</p>
      </li>
      <li>
        <strong className="text-foreground">Gere o Refresh Token.</strong>{' '}
        Abra o <AdsHelpLink href={playground}>OAuth 2.0 Playground</AdsHelpLink>. Na engrenagem, marque <strong>Use your own OAuth credentials</strong> e informe o mesmo Client ID e Client Secret. Em <strong>Step 1</strong>, cole a permissão acima em <strong>Input your own scopes</strong> e clique em <strong>Authorize APIs</strong>. Entre com o e-mail que tem acesso aos anúncios e use a chave de acesso (passkey).
        <p className="mt-2">Em <strong>Step 2</strong>, clique em <strong>Exchange authorization code for tokens</strong> e copie o valor de <strong>Refresh token</strong> para o formulário.</p>
      </li>
  </AdsSetupGuide>;
}

function FieldExample({ field }: { field: Field }) {
  if ('screenshot' in field) {
    const { file, height, alt, source } = field.screenshot;
    return <figure className="space-y-1.5">
      <Image src={`/guides/google-ads/${file}.webp`} width={720} height={height} alt={alt}
        unoptimized className="h-auto w-full rounded-md" />
      <figcaption className="flex flex-wrap items-center justify-between gap-1 text-xs text-foreground-muted">
        <span>Captura recortada com valores ocultos</span>
        <span className="flex flex-wrap gap-x-2">
          <AdsHelpLink href={source}>Google Codelabs</AdsHelpLink>
          <AdsHelpLink href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</AdsHelpLink>
        </span>
      </figcaption>
    </figure>;
  }

  const isManager = field.key === 'loginCustomerId';
  return <figure className="space-y-1.5">
    <div aria-hidden="true" className="overflow-hidden rounded-md border border-border bg-surface-subtle">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs font-medium">
        <span className="text-foreground-muted">Google Ads</span>
        {isManager
          ? <span className="order-first inline-flex items-center gap-1 rounded border border-primary/60 px-2 py-1">Gerenciadora <ChevronDown className="size-3.5" /></span>
          : <span className="rounded-full border border-primary/60 p-1"><UserRound className="size-4" /></span>}
      </div>
      <div className={`flex px-3 py-3 ${isManager ? 'justify-start' : 'justify-end'}`}>
        <div className="rounded-md border border-primary/50 bg-surface px-3 py-2 text-sm">
          <p className="font-medium">{isManager ? 'Gerenciadora de exemplo' : 'Conta de anúncios de exemplo'}</p>
          <p className="mt-0.5 font-mono text-xs font-semibold text-primary">{isManager ? '987-654-3210' : '123-456-7890'}</p>
        </div>
      </div>
    </div>
    <figcaption className="flex flex-wrap items-center justify-between gap-1 text-xs text-foreground-muted">
      <span>Ilustração com uma conta fictícia</span>
      <AdsHelpLink href={accountIdHelp}>Ajuda do Google Ads</AdsHelpLink>
    </figcaption>
  </figure>;
}

export default function GoogleAdsConnectForm(props: AdsConnectFormProps) {
  return <AdsConnectWizard {...props} fields={fields} platform="o Google" validate={fieldError} renderHelp={field => <>
    <FieldExample field={field} />
    {field.kind !== 'account' && <GoogleAdsSetupGuide key={field.key} />}
  </>} />;
}
