'use client';

import { useId, useState } from 'react';
import { ArrowUpRight, Check, ChevronDown, ShieldCheck } from 'lucide-react';
import type { AdCredentials } from '../../lib/ads-types';
import Button from '../ui/button';
import Input from '../ui/input';

const fields = [
  { key: 'accountId', label: 'ID da conta de anúncios do cliente', hint: 'Copie os 10 dígitos da conta no Google Ads, como 123-456-7890.', kind: 'account' },
  { key: 'loginCustomerId', label: 'ID da conta gerenciadora (MCC)', hint: 'Preencha apenas se você acessa o cliente por uma gerenciadora.', kind: 'account', optional: true },
  { key: 'clientId', label: 'OAuth Client ID', hint: 'Copie o ID do cliente OAuth em Google Auth Platform › Clientes.', kind: 'client' },
  { key: 'clientSecret', label: 'OAuth Client Secret', hint: 'Use o segredo do mesmo cliente OAuth.', kind: 'secret' },
  { key: 'refreshToken', label: 'OAuth Refresh Token', hint: 'Copie o campo Refresh token gerado após autorizar o acesso aos anúncios.', kind: 'secret' },
] as const;

type Field = (typeof fields)[number];
type FieldKey = Field['key'];
type Values = Record<FieldKey, string>;

const scope = 'https://www.googleapis.com/auth/adwords';
const playground = 'https://developers.google.com/oauthplayground';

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

function GoogleAdsSetupGuide() {
  return <details className="group rounded-md border border-border bg-surface-subtle">
    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-md px-4 py-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
      Onde encontrar as credenciais no Google
      <ChevronDown className="size-4 shrink-0 text-foreground-muted transition-transform group-open:rotate-180" aria-hidden="true" />
    </summary>
    <ol className="list-decimal space-y-3 border-t border-border py-4 pl-9 pr-4 text-sm text-foreground-muted">
      <li>
        <strong className="text-foreground">Ative a Google Ads API.</strong>{' '}
        Abra a <a href="https://console.cloud.google.com/apis/api/googleads.googleapis.com/overview" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">Visão geral da API no Google Cloud</a> no projeto que vai usar. Para consultar uma conta real, o projeto precisa ter acesso Explorer ou superior. Se constar Test, solicite acesso Explorer nessa página.
      </li>
      <li>
        <strong className="text-foreground">Crie as credenciais OAuth.</strong>{' '}
        No mesmo projeto, abra <strong>Google Auth Platform</strong>, configure a tela de consentimento e adicione a permissão <code className="break-all">{scope}</code> em <strong>Acesso a dados</strong>. Em <strong>Clientes</strong>, crie um cliente do tipo <strong>Aplicativo da Web</strong> e cadastre <code className="break-all">{playground}</code> como URI de redirecionamento autorizado. Copie o Client ID e o Client Secret. Se o app for externo e estiver em teste, adicione em <strong>Público-alvo</strong> o e-mail que vai autorizar o acesso.
      </li>
      <li>
        <strong className="text-foreground">Gere o Refresh Token.</strong>{' '}
        Abra o <a href={playground} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">OAuth 2.0 Playground</a>. Na engrenagem, marque <strong>Use your own OAuth credentials</strong> e informe o mesmo Client ID e Client Secret. Adicione a permissão acima em <strong>Step 1</strong> e clique em <strong>Authorize APIs</strong>. Entre com o e-mail que tem acesso aos anúncios e use a chave de acesso (passkey). Em <strong>Step 2</strong>, clique em <strong>Exchange authorization code for tokens</strong> e copie o valor de <strong>Refresh token</strong>.
      </li>
    </ol>
    <a href="https://developers.google.com/google-ads/api/docs/oauth/single-user-authentication" target="_blank" rel="noreferrer" className="mx-4 mb-4 inline-flex items-center gap-1 text-sm text-primary underline underline-offset-2">
      Guia oficial de autorização <ArrowUpRight className="size-3" aria-hidden="true" />
    </a>
  </details>;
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
  const [attempted, setAttempted] = useState(false);
  const required = fields.filter(field => !('optional' in field));
  const remaining = required.filter(field => fieldError(field, values)).length;
  const firstInvalid = fields.find(field => fieldError(field, values));

  return <form className="space-y-5" noValidate onSubmit={event => {
    event.preventDefault();
    if (busy) return;
    if (firstInvalid) {
      setAttempted(true);
      const input = event.currentTarget.elements.namedItem(firstInvalid.key);
      if (input instanceof HTMLElement) input.focus();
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
    <GoogleAdsSetupGuide />
    <fieldset disabled={busy} className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
      {fields.map(field => {
        const inputId = `${id}-${field.key}`;
        const validation = fieldError(field, values);
        const showError = (attempted || touched[field.key]) ? validation : undefined;
        const isFilled = Boolean(values[field.key].trim()) && !validation;
        const optional = 'optional' in field;
        return <div key={field.key} className={field.key === 'refreshToken' ? 'min-w-0 sm:col-span-2' : 'min-w-0'}>
          <Input
            id={inputId}
            name={field.key}
            label={`${field.label}${optional ? ' · se aplicável' : ''}`}
            type={field.kind === 'secret' ? 'password' : 'text'}
            inputMode={field.kind === 'account' ? 'numeric' : undefined}
            autoComplete={field.kind === 'account' ? 'off' : 'new-password'}
            autoCapitalize="none"
            spellCheck={false}
            required={!optional}
            maxLength={field.kind === 'account' ? 34 : 8192}
            value={values[field.key]}
            error={showError}
            aria-describedby={`${inputId}-hint ${inputId}-status`}
            onBlur={() => setTouched(previous => ({ ...previous, [field.key]: true }))}
            onChange={event => {
              const value = event.target.value;
              setValues(previous => ({ ...previous, [field.key]: value }));
              onEdit();
            }}
          />
          <p id={`${inputId}-hint`} className="mt-1.5 text-xs leading-relaxed text-foreground-muted">{field.hint}</p>
          <p id={`${inputId}-status`} role="status" className="mt-1 flex items-center gap-1.5 text-xs font-medium text-success empty:mt-0">
            {isFilled && <><Check className="size-3.5 shrink-0" aria-hidden="true" /> {field.kind === 'secret' ? 'Preenchido' : 'Formato correto'}</>}
          </p>
        </div>;
      })}
    </fieldset>
    {error && <p role="alert" className="rounded-md bg-danger-subtle p-3 text-sm text-danger">{error}</p>}
    <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2 text-xs leading-relaxed text-foreground-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div>
          <p role="status" className="font-medium text-foreground">{busy ? 'Verificando o acesso com o Google…' : remaining > 0
            ? `${required.length - remaining} de ${required.length} campos obrigatórios preenchidos corretamente`
            : firstInvalid ? 'Confira o ID da gerenciadora antes de continuar.' : 'Campos prontos para testar'}</p>
          <p>O NV Hub só salva a conexão após o Google confirmar o acesso.</p>
        </div>
      </div>
      <Button className="shrink-0" type="submit" isLoading={busy}>{busy ? 'Verificando…' : 'Testar e conectar'}</Button>
    </div>
  </form>;
}
