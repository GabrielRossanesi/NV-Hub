'use client';

import { ChevronDown } from 'lucide-react';
import { accountIdValue } from '../../lib/ads-validation';
import AdsConnectWizard, { AdsHelpLink, AdsSetupGuide, type AdsConnectField, type AdsConnectFormProps } from './ads-connect-wizard';

const adsManager = 'https://adsmanager.facebook.com/adsmanager/manage/campaigns';
const systemUsers = 'https://business.facebook.com/settings/system-users';
const apps = 'https://developers.facebook.com/apps/';
const tokenGuide = 'https://developers.facebook.com/docs/business-management-apis/system-users/install-apps-and-generate-tokens';

const fields = [
  {
    key: 'accountId', kind: 'account', allowAccountPrefix: true,
    label: 'ID da conta de anúncios', shortLabel: 'Conta',
    title: 'Localize o ID da conta de anúncios',
    hint: 'No Gerenciador de Anúncios, abra o seletor de contas no topo. Selecione a conta do cliente e copie o número que aparece abaixo do nome. Você pode colar o ID com ou sem act_.',
    href: adsManager, linkLabel: 'Abrir o Gerenciador de Anúncios',
  },
  {
    key: 'accessToken', kind: 'secret',
    label: 'Token de acesso com ads_read', shortLabel: 'Token',
    title: 'Gere um token de acesso com ads_read',
    hint: 'Abra o usuário do sistema autorizado para esta conta, clique em Gerar token e escolha o aplicativo da Marketing API. Marque ads_read e copie o token gerado.',
    href: systemUsers, linkLabel: 'Abrir Usuários do sistema na Meta',
  },
] as const satisfies readonly AdsConnectField[];

function validate(field: (typeof fields)[number], value: string) {
  if (field.key === 'accountId') {
    try { accountIdValue('meta', value); }
    catch { return 'Informe o ID numérico da conta de anúncios, com ou sem act_.'; }
  }
}

function MetaFieldExample({ token }: { token: boolean }) {
  return <figure className="space-y-1.5">
    <div className="overflow-hidden rounded-md border border-border bg-surface-subtle">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2 text-xs font-medium">
        <span className="text-foreground-muted">{token ? 'Configurações do negócio' : 'Gerenciador de Anúncios'}</span>
        <span className="inline-flex items-center gap-1 rounded border border-primary/60 px-2 py-1">
          {token ? 'Gerar token' : 'Seletor de contas'}
          {!token && <ChevronDown className="size-3.5" aria-hidden="true" />}
        </span>
      </div>
      <div className="px-3 py-3">
        <div className="w-fit max-w-full space-y-1 rounded-md border border-primary/50 bg-surface px-3 py-2 text-sm">
          <p className="font-medium">{token ? 'Permissão selecionada' : 'Conta de anúncios de exemplo'}</p>
          <p className="font-mono text-xs font-semibold text-primary">{token ? 'ads_read' : '123456789012345'}</p>
          {token && <p className="text-xs text-foreground-muted">Token gerado · <span aria-hidden="true">••••••••••••</span><span className="sr-only">valor oculto</span></p>}
        </div>
      </div>
    </div>
    <figcaption className="text-xs text-foreground-muted">Ilustração com dados fictícios</figcaption>
  </figure>;
}

function MetaSetupGuide() {
  return <AdsSetupGuide title="Configuração inicial no Meta Business"
    footer={<AdsHelpLink href={tokenGuide}>Guia oficial de geração de tokens</AdsHelpLink>}>
    <li>
      <strong className="text-foreground">Prepare o aplicativo.</strong>{' '}
      Em <AdsHelpLink href={apps}>Meus aplicativos na Meta</AdsHelpLink>, configure um aplicativo com a Marketing API e vincule-o ao mesmo portfólio empresarial do usuário do sistema.
    </li>
    <li>
      <strong className="text-foreground">Atribua a conta de anúncios.</strong>{' '}
      Em <AdsHelpLink href={systemUsers}>Usuários do sistema</AdsHelpLink>, selecione ou crie um usuário do sistema. Em <strong>Atribuir ativos</strong>, selecione a conta do cliente e permita visualizar o desempenho. Se a conta for de outro portfólio, confirme se ela foi compartilhada com seu portfólio.
    </li>
    <li>
      <strong className="text-foreground">Gere o token com permissão de leitura.</strong>{' '}
      Selecione <strong>Gerar token</strong>, escolha o aplicativo e marque <code>ads_read</code>. Se a permissão estiver indisponível, confira o vínculo do aplicativo e o nível de acesso em Permissões e recursos. A Meta pode exigir revisão para acessar contas de terceiros.
    </li>
  </AdsSetupGuide>;
}

export default function MetaAdsConnectForm(props: AdsConnectFormProps) {
  return <AdsConnectWizard {...props} fields={fields} platform="a Meta" validate={validate} renderHelp={field => <>
    <MetaFieldExample token={field.kind === 'secret'} />
    {field.kind === 'secret' && <MetaSetupGuide />}
  </>} />;
}
