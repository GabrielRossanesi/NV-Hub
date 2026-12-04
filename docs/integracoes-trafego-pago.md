# Tráfego pago por cliente

As configurações reais da empresa ficam em `/configuracoes`. Cada cliente possui uma aba **Tráfego pago**, acessível também por `/clientes/ID?tab=trafego`.

## Disponível nesta implementação

- Alteração persistida do nome da empresa, com autorização e auditoria.
- Contas Google Ads e Meta Ads por empresa e cliente. Uma conta de anúncios só pode pertencer a um cliente dentro da mesma empresa, para evitar atribuir o mesmo investimento a clientes diferentes.
- Instruções para obter credenciais, teste real antes de salvar, sincronização manual, reconexão e desconexão. Não há login OAuth por redirecionamento; o administrador obtém as credenciais nas plataformas e informa os campos indicados na interface.
- Credenciais cifradas com AES-256-GCM, chave exclusiva do servidor e contexto vinculado à empresa, cliente, plataforma e conta. As consultas da interface nunca devolvem as credenciais.
- Relatório dos últimos 30 dias completos no fuso da conta: campanhas, estado atual, investimento, cliques, impressões, CPC, CPM, CTR, conversões e custo por conversão/lead. Não se somam moedas de contas diferentes. Campanhas sem atividade são incluídas; gastos de campanhas removidas que a plataforma retornar também entram no total.
- Orçamento planejado manualmente por conta; saldo calculado sobre o mesmo período do relatório. O orçamento não altera campanhas ou limites nas plataformas. O saldo real de crédito não é consultado. Na Meta, `balance` é exibido como **valor a pagar**, separado do orçamento.
- Gerador de links com UTMs e ID dinâmico da campanha.
- Captura de contatos por endpoint autenticado, chave por cliente e deduplicação por `externalId`. Lista dos 50 contatos mais recentes e contagem total.

Somente proprietários e administradores com acesso de escrita em Clientes gerenciam conexões e chaves. A consulta respeita a permissão de leitura em Clientes. O suporte da plataforma continua sujeito às regras existentes de MFA e leitura/gravação; ações de suporte são identificadas na auditoria.

## Ativação do ambiente

1. Identificar o banco que contém os dados válidos do NV Hub e conferir `DATABASE_URL`, `DIRECT_URL`, o histórico de migrations e os papéis de runtime. Não trocar Railway/Supabase com base apenas nos nomes das variáveis auxiliares.
2. Aplicar a migration `20261202180000_client_ad_integrations`, após conferir as migrations anteriores e o destino autorizado. Ela adiciona quatro tabelas, chaves compostas de cliente/empresa, índices, validações e políticas que bloqueiam os papéis da Data API, seguindo a política existente do Hub. Não altera registros de clientes ou campanhas externas.
3. Configurar `NVHUB_INTEGRATIONS_KEY` no servidor com 32 bytes aleatórios em hexadecimal (64 caracteres). Exemplo para gerar uma chave em terminal privado: `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"`. Guardar no gerenciador de segredos do ambiente; nunca usar `NEXT_PUBLIC_`, versionar, enviar por chat ou colocar no site do cliente. Alterar essa chave exige recadastrar as credenciais existentes; preservar a chave no backup seguro.
4. Versões utilizadas por padrão: `GOOGLE_ADS_API_VERSION=v26` e `META_ADS_API_VERSION=v27.0`. Podem ser definidas no servidor conforme a versão suportada pelo aplicativo e validadas em homologação.
5. Publicar o código no ambiente de destino, abrir Configurações, escolher o cliente e conectar uma conta com acesso válido. Confirmar moeda, fuso, intervalo, campanhas e atualização após recarregar.
6. Para registrar contatos, habilitar a captura do cliente, copiar a chave exibida uma única vez e configurar o envio no backend do formulário. Não colocar essa chave em scripts públicos, GTM ou URLs.

No Google Ads, informe o ID da conta do cliente, o OAuth Client ID, o Client Secret e o Refresh Token autorizado com o escopo `https://www.googleapis.com/auth/adwords`. Preencha o ID da MCC quando o acesso à conta do cliente passar por uma gerenciadora. Para contas reais, o projeto Google Cloud das credenciais OAuth precisa ter acesso Explorer ou superior. O Google encerrou a exigência do Developer Token. O formulário confere os campos durante o preenchimento, e **Testar e conectar** verifica o acesso na API antes de salvar. [Migração do Developer Token](https://developers.google.com/google-ads/api/docs/api-policy/developer-token)

Na Meta, informe o ID da conta e o token com `ads_read` e acesso ao ativo. O acesso a contas de terceiros pode exigir revisão e permissões adicionais nas plataformas.

## Captura de leads

Requisição do servidor do site do cliente:

```http
POST /api/leads/capture
Authorization: Bearer CHAVE_DO_CLIENTE
Content-Type: application/json
```

```json
{
  "externalId": "identificador-estavel-do-envio",
  "name": "Contato de exemplo",
  "email": "contato@exemplo.com",
  "phone": "11999990000",
  "utm_source": "google",
  "utm_medium": "cpc",
  "utm_campaign": "nome-da-campanha",
  "campaignId": "123456789",
  "gclid": "identificador-de-clique"
}
```

`externalId`, `name` e pelo menos um de `email`/`phone` são obrigatórios. Campos opcionais adicionais: `utm_content`, `utm_term`, `fbclid`. O site deve preservar os parâmetros da URL até o envio. O Hub guarda a atribuição recebida; não confirma a autenticidade do clique nem consulta retrospectivamente a jornada de navegação.

A chave determina a empresa e o cliente; esses IDs no payload são ignorados. Reenvios com o mesmo `externalId` não alteram o contato já recebido. Respostas: 202 recebido/reenvio aceito; 400 payload inválido; 401 chave revogada/destino indisponível; 429 limite temporário, respeitar `Retry-After`; 503 indisponibilidade, reenviar com o mesmo ID. JSON limitado a 16 KB; limites de 60 envios/minuto por chave e 120/minuto por origem. O endpoint não permite CORS e não utiliza cookies de sessão. Use o cabeçalho confiável de IP já configurado no Hub; sem ele, a origem é compartilhada como `unknown`.

Rotacionar a chave invalida a anterior. Desativar captura preserva os contatos. Desconectar uma conta remove suas credenciais e seu relatório atual, preservando os contatos. Clientes arquivados e empresas suspensas/arquivadas não recebem leads.

## Próxima etapa

Importação de formulários nativos de lead do Google/Meta, ingestão de conversas, funil de atendimento, vendas fechadas, receita e ROI não fazem parte desta etapa. Conectar uma conta de anúncios consulta métricas; não instala pixels, não envia eventos para a Conversions API e não importa automaticamente contatos de WhatsApp. Conversões reportadas pelas plataformas podem usar regras de atribuição diferentes e não equivalem ao número de contatos capturados. Não calcular ROI sem receita atribuída e uma definição de custos.

O relatório atual é um snapshot substituído a cada sincronização; não há histórico diário nem rotina agendada nesta etapa.

## Verificações

`npm run test:client-ads` exercita validação, criptografia, moedas, métricas, datas/fusos, paginação, erros de API, permissões, filtros de empresa/cliente, conflito de atualização e captura HTTP/deduplicação com adaptadores em memória. Não comprova conexão real com plataformas, execução das migrations ou persistência PostgreSQL. Complementar com `npx tsc --noEmit`, lint e build; homologar a conexão e o reload em banco antes de declarar o ambiente real ativo.

Fontes oficiais utilizadas: [Google Ads OAuth](https://developers.google.com/google-ads/api/docs/oauth/overview), [autorização REST Google](https://developers.google.com/google-ads/api/rest/auth), [Meta Insights](https://developers.facebook.com/documentation/ads-commerce/marketing-api/insights), [conta de anúncios Meta](https://developers.facebook.com/documentation/ads-commerce/marketing-api/reference/ad-account), [moedas e offsets Meta](https://developers.facebook.com/documentation/ads-commerce/marketing-api/currencies).

### Estado verificado em 02/12/2026

- 106 verificações de tráfego pago, captura, proxy e renderização do perfil, e 98 cenários de segurança existentes passaram com adaptadores em memória.
- TypeScript e validação Prisma passaram. Lint completo: zero erros e dois avisos preexistentes em scripts de homologação.
- Build de produção passou com `npx next build --webpack` e com o comando padrão `npm run build` (Turbopack), executado fora do sandbox. A falha inicial do Turbopack era restrita à abertura de subprocesso no sandbox local; o comando padrão do projeto foi preservado.
- Revisão visual dos componentes reais renderizados com dados sintéticos: desktop, mobile de 390/360 px, temas claro/escuro e estado sem contas. Sem overflow da página em 360 px; tabelas possuem rolagem própria. Essa prévia era estática e não comprova as interações com banco.
- O usuário confirmou Supabase como banco válido e autorizou migration, commit, push e deploy. As migrations anteriores tiveram checksums conferidos, e a nova migration foi aplicada. As contagens de empresas/clientes permaneceram iguais. RLS e bloqueio dos papéis da Data API foram verificados nas quatro tabelas novas.
- Seis verificações no PostgreSQL passaram em transações revertidas: leitura do relatório salvo, deduplicação de contatos, rotação da chave, rejeição de vínculo com cliente de outra empresa, rejeição da mesma conta para dois clientes e ausência de dados sintéticos persistidos.
- A configuração local foi alinhada ao Supabase. A chave de proteção também foi configurada como segredo de produção na Vercel, sem expor seu valor. O commit e o deployment identificam a publicação desta versão.
- Nenhuma conta de anúncios real foi conectada e nenhum dado de cliente real foi alterado. A validação das APIs com credenciais reais acontece após o cadastro das contas pela interface.
- A conferência autenticada em produção identificou uma consulta antiga de limite demonstrativo no modal de tarefas do perfil. A consulta agora só é feita no sandbox; a regressão executa a renderização do perfil nos dois modos e mantém os métodos demonstrativos bloqueados no modo real.
- O proxy permite acesso sem cookie somente ao caminho exato `/api/leads/capture`, que autentica pelo Bearer do cliente no próprio handler. Rotas vizinhas e demais rotas internas continuam protegidas pela sessão; a regressão cobre esses limites.
- Seis verificações HTTP passaram no domínio de produção com empresa/cliente/contato sintéticos: recebimento 202, reenvio 202, deduplicação persistida, atribuição preservada, recusa de chave inválida e recusa após desativação. Os dados sintéticos foram removidos ao terminar; os clientes reais foram preservados.
- Os campos de credenciais de anúncios usam `autocomplete="new-password"` para evitar o preenchimento com a senha de login já salva no navegador.
