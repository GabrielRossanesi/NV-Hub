'use client';

import Image from 'next/image';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, ShieldCheck, UserRound } from 'lucide-react';
import type { AdCredentials } from '../../lib/ads-types';
import Button from '../ui/button';
import Input from '../ui/input';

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
type FieldKey = Field['key'];
type Values = Record<FieldKey, string>;

function fieldError(field: Field, values: Values) {
  const value = values[field.key].trim();
  if (!value) return 'optional' in field ? undefined : 'Preencha este campo.';
  if (field.kind === 'account') {
    if (!/^(?:\d{10}|\d{3}-\d{3}-\d{4})$/.test(value)) return 'Informe 10 dígitos, com ou sem hífens.';
    if (field.key === 'loginCustomerId' && value.replaceAll('-', '') === values.accountId.trim().replaceAll('-', '')) {
      return 'Informe o ID da gerenciadora, diferente do ID da conta do cliente.';
    }
  }
  if (field.kind === 'client' && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(value)) {
    return 'Copie o Client ID completo, terminado em .apps.googleusercontent.com.';
  }
  if (field.kind === 'secret' && /[\s\u0000-\u001f\u007f]/.test(value)) return 'Cole a credencial sem espaços ou quebras de linha.';
}

function GoogleHelpLink({ href, children }: { href: string; children: string }) {
  return <a href={href} target="_blank" rel="noreferrer" className="rounded-sm font-medium text-primary underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
    {children}<ArrowUpRight className="ml-0.5 inline-block size-3 align-text-bottom" aria-hidden="true" />
    <span className="sr-only"> (abre em nova aba)</span>
  </a>;
}

function GoogleAdsSetupGuide() {
  return <details className="group rounded-md border border-border bg-surface-subtle">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-md px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
      Configuração inicial no Google Cloud e Playground
      <ChevronDown className="size-4 shrink-0 text-foreground-muted transition-transform group-open:rotate-180" aria-hidden="true" />
    </summary>
    <ol className="list-decimal space-y-3 border-t border-border py-4 pl-9 pr-4 text-sm text-foreground-muted">
      <li>
        <strong className="text-foreground">Ative a Google Ads API.</strong>{' '}
        Abra a <GoogleHelpLink href="https://console.cloud.google.com/apis/api/googleads.googleapis.com/overview">Visão geral da API no Google Cloud</GoogleHelpLink> e selecione o projeto que vai usar. Para consultar uma conta real, solicite acesso Explorer nessa tela se o nível atual for Test.
      </li>
      <li>
        <strong className="text-foreground">Crie as credenciais OAuth.</strong>{' '}
        No mesmo projeto, abra <GoogleHelpLink href={cloudClients}>Google Auth Platform › Clientes</GoogleHelpLink>. Configure a tela de consentimento e adicione a permissão <code className="break-all">{scope}</code> em <strong>Acesso a dados</strong>. Se o app for externo e estiver em teste, adicione em <strong>Público-alvo</strong> o e-mail que vai autorizar o acesso.
        <p className="mt-2">Em <strong>Clientes</strong>, escolha <strong>Criar cliente</strong> e selecione <strong>Aplicativo da Web</strong>. Em <strong>URIs de redirecionamento autorizados</strong>, adicione <code className="break-all">{playground}</code>. Copie o ID e guarde o segredo exibido na criação.</p>
      </li>
      <li>
        <strong className="text-foreground">Gere o Refresh Token.</strong>{' '}
        Abra o <GoogleHelpLink href={playground}>OAuth 2.0 Playground</GoogleHelpLink>. Na engrenagem, marque <strong>Use your own OAuth credentials</strong> e informe o mesmo Client ID e Client Secret. Em <strong>Step 1</strong>, cole a permissão acima em <strong>Input your own scopes</strong> e clique em <strong>Authorize APIs</strong>. Entre com o e-mail que tem acesso aos anúncios e use a chave de acesso (passkey).
        <p className="mt-2">Em <strong>Step 2</strong>, clique em <strong>Exchange authorization code for tokens</strong> e copie o valor de <strong>Refresh token</strong> para o formulário.</p>
      </li>
    </ol>
    <p className="mx-4 mb-4 text-sm">
      <GoogleHelpLink href="https://developers.google.com/google-ads/api/docs/oauth/single-user-authentication">Guia oficial de autorização</GoogleHelpLink>
    </p>
  </details>;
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
          <GoogleHelpLink href={source}>Google Codelabs</GoogleHelpLink>
          <GoogleHelpLink href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</GoogleHelpLink>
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
      <GoogleHelpLink href={accountIdHelp}>Ajuda do Google Ads</GoogleHelpLink>
    </figcaption>
  </figure>;
}

export default function GoogleAdsConnectForm({ busy, error, onEdit, onSubmit }: {
  busy: boolean;
  error: string;
  onEdit: () => void;
  onSubmit: (accountId: string, credentials: AdCredentials) => Promise<void>;
}) {
  const id = useId();
  const [values, setValues] = useState<Values>({ accountId: '', loginCustomerId: '', clientId: '', clientSecret: '', refreshToken: '' });
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({});
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextFocus = useRef<'heading' | 'input' | null>(null);
  const field = fields[step];
  const inputId = `${id}-${field.key}`;
  const optional = 'optional' in field;
  const finalStep = step === fields.length - 1;
  const value = values[field.key];
  const validation = fieldError(field, values);
  const isFilled = Boolean(value.trim()) && !validation;
  const completed = fields.map((item, index) => !fieldError(item, values) &&
    (Boolean(values[item.key].trim()) || ('optional' in item && reached > index)));
  const progress = Math.round(completed.filter(Boolean).length / fields.length * 100);

  useEffect(() => {
    if (nextFocus.current === 'heading') headingRef.current?.focus();
    if (nextFocus.current === 'input') inputRef.current?.focus();
    nextFocus.current = null;
  }, [step]);

  function goToStep(index: number, focus: 'heading' | 'input' = 'heading') {
    if (index === step) {
      if (focus === 'input') inputRef.current?.focus();
      return;
    }
    nextFocus.current = focus;
    setStep(index);
  }

  return <form className="space-y-5" noValidate onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    const invalidIndex = finalStep ? fields.findIndex(item => fieldError(item, values)) : validation ? step : -1;
    if (invalidIndex >= 0) {
      const key = fields[invalidIndex].key;
      setTouched(previous => ({ ...previous, [key]: true }));
      goToStep(invalidIndex, 'input');
      return;
    }
    if (!finalStep) {
      setReached(previous => Math.max(previous, step + 1));
      goToStep(step + 1);
      return;
    }
    const { accountId, ...credentials } = values;
    void onSubmit(accountId.trim(), {
      clientId: credentials.clientId.trim(),
      clientSecret: credentials.clientSecret.trim(),
      refreshToken: credentials.refreshToken.trim(),
      loginCustomerId: credentials.loginCustomerId.trim(),
    });
  }}>
    <nav aria-label="Etapas da conexão" className="space-y-3">
      <div className="flex justify-between gap-2 text-xs font-medium">
        <span className="text-foreground-muted">Etapa {step + 1} de {fields.length}</span>
        <span className="tabular-nums text-foreground">{progress}% preenchido</span>
      </div>
      <progress aria-label="Progresso do preenchimento" max={100} value={progress}
        className="block h-1.5 w-full appearance-none overflow-hidden rounded-full bg-surface-subtle [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-surface-subtle [&::-webkit-progress-value]:bg-primary" />
      <ol className="grid grid-cols-5 gap-1 sm:gap-2">
        {fields.map((item, index) => <li key={item.key} className="min-w-0">
          <button type="button" aria-current={index === step ? 'step' : undefined}
            aria-label={`Etapa ${index + 1} · ${item.label}${completed[index] ? ' · concluída' : ''}`}
            disabled={busy || index > reached} onClick={() => goToStep(index)}
            className={`flex min-h-11 w-full flex-col items-center justify-center gap-1 rounded-md border px-0.5 py-1.5 text-[11px] leading-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default sm:flex-row sm:gap-1.5 sm:text-xs ${step === index
              ? 'border-primary/45 bg-primary-subtle font-semibold text-foreground'
              : 'border-transparent text-foreground-muted enabled:hover:bg-surface-subtle disabled:opacity-60'}`}>
            {completed[index] ? <Check className="size-3.5 shrink-0 text-success" aria-hidden="true" /> : <span aria-hidden="true">{index + 1}</span>}
            <span className="whitespace-nowrap">{item.shortLabel}</span>
          </button>
        </li>)}
      </ol>
    </nav>

    <section aria-labelledby={`${id}-step`} className="space-y-4">
      <div className="space-y-1">
        <h4 id={`${id}-step`} ref={headingRef} tabIndex={-1} className="text-base font-semibold leading-snug">{field.title}</h4>
        <div id={`${inputId}-hint`} className="space-y-1 text-sm leading-relaxed text-foreground-muted">
          <p>{field.hint}</p>
          <GoogleHelpLink href={field.href}>{field.linkLabel}</GoogleHelpLink>
        </div>
      </div>
      <FieldExample field={field} />
      {field.kind !== 'account' && <GoogleAdsSetupGuide key={field.key} />}
      <fieldset disabled={busy} className="space-y-1">
        <Input
          key={field.key}
          ref={inputRef}
          id={inputId}
          name={field.key}
          label={`${field.label}${optional ? ' · opcional' : ''}`}
          type={field.kind === 'secret' ? 'password' : 'text'}
          inputMode={field.kind === 'account' ? 'numeric' : undefined}
          autoComplete={field.kind === 'account' ? 'off' : 'new-password'}
          autoCapitalize="none"
          spellCheck={false}
          required={!optional}
          maxLength={field.kind === 'account' ? 34 : 8192}
          value={value}
          error={touched[field.key] ? validation : undefined}
          aria-describedby={`${inputId}-hint ${inputId}-status`}
          onBlur={() => setTouched(previous => ({ ...previous, [field.key]: true }))}
          onChange={event => {
            const nextValue = event.target.value;
            setValues(previous => ({ ...previous, [field.key]: nextValue }));
            onEdit();
          }}
        />
        <p id={`${inputId}-status`} role="status" className="flex items-center gap-1.5 text-xs font-medium text-success empty:sr-only">
          {isFilled && <><Check className="size-3.5 shrink-0" aria-hidden="true" /> {field.kind === 'secret' ? 'Preenchido' : 'Formato correto'}</>}
        </p>
      </fieldset>
    </section>

    {finalStep && error && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error}</p>}
    <div className="space-y-3 border-t border-border pt-4">
      {finalStep && <p role="status" className="flex items-center gap-2 text-xs leading-relaxed text-foreground-muted">
        <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
        {busy ? 'Verificando o acesso com o Google…' : 'O NV Hub só salva a conexão após o Google confirmar o acesso.'}
      </p>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {step > 0 && <Button type="button" variant="outline" disabled={busy} onClick={() => goToStep(step - 1)}>Voltar</Button>}
        <Button type="submit" isLoading={busy}>{finalStep ? busy ? 'Verificando…' : 'Testar e conectar' : optional && !value.trim() ? 'Pular etapa' : 'Avançar'}</Button>
      </div>
    </div>
  </form>;
}
