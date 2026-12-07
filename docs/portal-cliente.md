# Portal do cliente do NV Hub

## Arquitetura encontrada

O NV Hub usa Next.js App Router, Better Auth e Prisma com PostgreSQL. `Organization` representa a empresa contratante. `Member` representa a equipe e os papéis operacionais dessa empresa. `Client` representa o cliente atendido. A aprovação avulsa e o portal anterior usam links temporários. Eles continuam disponíveis no fluxo de publicações.

O portal com conta usa a mesma tabela de usuários, a mesma sessão e a mesma credencial Better Auth. A conta externa recebe `portalOnly` e não vira `Member` da agência. `ClientPortalAccess` associa a identidade ao cliente por uma chave estrangeira composta com a organização. A mesma pessoa pode aceitar convites para mais de um cliente com o mesmo e-mail. Cada acesso continua com permissões e histórico próprios.

Os módulos aproveitam o catálogo `CompanyService` e os vínculos `ClientService`, as publicações e sua transição de aprovação, `CapturedLead` e `LeadActivity`, captura autenticada de formulários, `AdConnection` e `AdCampaign`, e o histórico `AuditLog`. Os registros de leads e publicações continuam sendo os mesmos usados pela operação administrativa.

## Fluxo da agência

1. Abra **Clientes → perfil do cliente → Dados da Empresa → Portal do cliente** como proprietário ou administrador. Ative o acesso com conta.
2. Vincule os serviços contratados. Em **Serviços e módulos**, associe cada serviço ao módulo que deve aparecer. Defina as vigências, pause a exposição quando necessário e informe o endereço HTTPS de sites e páginas quando houver.
3. Convide cada pessoa pelo e-mail. Defina leitura por módulo e conceda separadamente aprovação, edição de leads ou exportação. O fluxo oferece envio por e-mail quando o remetente estiver configurado. Também é possível copiar o link individual de uso único, válido por sete dias.
4. Acompanhe convites e últimos acessos. Renove o link, desative, reative ou revogue o vínculo. A prévia é somente leitura e usa as permissões atuais da pessoa selecionada.
5. Publique relatórios de texto com período, serviços, observações e recomendações. O cliente também pode gerar um relatório de resultados por serviço e comparar períodos com os indicadores disponíveis. A autorização de exportação libera CSV e impressão em PDF pelo navegador.

## Permissões

| Operação | Condições |
| --- | --- |
| Entrar no portal | Sessão Better Auth válida, conta externa verificada e vínculo ativo em empresa ativa, cliente acessível e portal ativado. |
| Ler um módulo | Permissão individual de leitura, serviço vinculado e vigente, catálogo ativo e módulo correspondente. Publicações também dependem da permissão da empresa. |
| Aprovar, solicitar ajustes ou comentar | Leitura de Social Media e permissão adicional de aprovação. A publicação deve pertencer ao cliente da sessão. Uma decisão exige publicação pendente. |
| Alterar atendimento | Leitura de Leads e permissão adicional de edição. A alteração valida organização, cliente, lead, sessão e versão do registro. |
| Consultar ou exportar relatório | Leitura de Relatórios e dos serviços associados ao relatório. O CSV passa também pela permissão de exportação e neutraliza fórmulas em células. |
| Gerenciar ou visualizar prévia | Proprietário ou administrador autorizado em Clientes no espaço de trabalho ativo. A prévia não atua em nome do cliente. |

O portal revalida o vínculo nas consultas, ações e rotas de mídia e exportação. Revogar o vínculo ou suspender a empresa retira o acesso em novas requisições, inclusive com sessão aberta. Os dados privados não passam por cache compartilhado. A RLS das novas tabelas segue a política do projeto para bloquear os papéis da Data API. O isolamento por cliente na conexão PostgreSQL da aplicação é aplicado pelas consultas Prisma e pelas chaves compostas. O papel de runtime da aplicação continua sujeito ao escopo implementado no servidor.

As publicações antigas mantêm as regras dos seus links. Para retirar um link público de publicações em circulação, revogue-o pelo controle de links existente. A revogação de uma conta do novo portal e a revogação de um link público são controles independentes.

## Rotas novas

| Rota | Uso |
| --- | --- |
| `/portal/entrar` e `/portal/convite` | Entrar ou aceitar um convite individual. |
| `/portal/recuperar` e `/portal/redefinir` | Recuperar e redefinir a senha com link de 30 minutos. |
| `/portal/area` | Escolher o cliente autorizado. |
| `/portal/area/[accessId]` | Visão geral, filtros, indicadores e histórico por período. |
| `/portal/area/[accessId]/{social,meta,google,leads,sites,reports,avisos,conta}` | Módulos e configurações pessoais. Publicações, leads e relatórios têm rotas de detalhe. |
| `/clientes/[id]/portal-previa/[accessId]` | Prévia administrativa com as permissões do vínculo escolhido. |
| `/api/portal/[accessId]/media/[publicationId]/[index]` | Mídia incorporada de publicação autorizada. |
| `/api/portal/[accessId]/reports/[reportId]` | Exportação CSV autorizada. |
| `/api/cron/portal-ads` | Sincronização de anúncios protegida pelo token de cron. |

## Integrações e dados

| Integração | Entrega e dependências |
| --- | --- |
| E-mail | Convites e recuperação com Resend e Better Auth. Configure `NVHUB_PORTAL_EMAIL_KEY`, `NVHUB_PORTAL_EMAIL_FROM` com domínio verificado e `BETTER_AUTH_URL` com o endereço canônico. A entrega deve ser homologada com uma caixa de teste. |
| Meta Marketing API | Usa as contas e credenciais criptografadas já vinculadas. O histórico captura campanhas, alcance diário da conta e detalhamentos de conjuntos e anúncios quando retornados. O portal não fornece acesso a credenciais, campanha editável ou orçamento. |
| Google Ads API | Usa as conexões OAuth existentes. O histórico captura campanhas e tipos, palavras-chave e termos de pesquisa quando disponíveis. O ROAS exibido usa valor de conversão informado pelo Google. Termos de Performance Max indisponíveis na consulta padrão exigem a fonte específica dessa modalidade. |
| Captura de formulários | Reaproveita `/api/leads/capture`, chaves por cliente, informações de origem, UTMs, identificadores de clique e deduplicação por `externalId`. Cliques e conversões atribuídos pelas plataformas permanecem indicadores de mídia. |
| Meta Lead Ads, Instagram Insights e GA4 | A conexão com Marketing API não concede automaticamente acesso aos leads de formulários nativos ou a métricas orgânicas e de sites. É necessária autorização específica de ativos, escopos e configuração de cada API. A UI apresenta estados sem dados. |

A sincronização automática usa `NVHUB_PORTAL_AD_SYNC=1`, `CRON_SECRET` e o agendamento Vercel. A rotina reivindica até oito contas elegíveis por execução, persiste o último dia fechado por conta e aplica retentativa com espera crescente. O tamanho do lote e a frequência devem ser dimensionados em homologação de acordo com a carteira. O cache começa a acumular histórico a partir da ativação. A tela identifica o último intervalo consolidado quando ainda não há cobertura para todo o intervalo selecionado. As contas e moedas são exibidas separadamente. Fuso, período, receitas e atribuição precisam ser compatíveis para futuros indicadores conjuntos de CPA e ROI comercial.

## Migrations e arquivos

- `20261207150000_authenticated_client_portal` amplia usuários, clientes, vínculos de serviço e leads. Adiciona vínculos de acesso externos, marca e relatórios. Preserva os links anteriores e inicia o acesso autenticado desativado em clientes existentes.
- `20261207160000_portal_ads_history` adiciona agendamento por conexão e cache histórico diário. Nenhuma migration remove dados ou colunas.
- `lib/portal-*.ts`, `app/portal`, `app/api/portal` e `app/api/cron/portal-ads` contêm as regras, rotas, interface e sincronização.
- `app/clientes/portal-management.ts`, `app/clientes/[id]/portal-previa` e `components/clients/portal-management-panel.tsx` contêm a gestão administrativa e a prévia.
- `lib/auth.ts`, `lib/tenant.ts`, `app/api/auth/[...better-auth]/route.ts`, `proxy.ts` e `next.config.ts` integram autenticação, separação entre contas, cabeçalhos HTTP e proteção de rotas. `app/admin/actions.ts` e `app/empresas/actions.ts` preservam a separação na hora de vincular integrantes da equipe.
- `lib/lead-follow-up-data.ts`, `lib/publication-approval.ts`, `app/publicacoes/actions.ts` e `app/trafego/atendimento/[id]/page.tsx` mantêm a integração com os fluxos administrativos. `lib/ads-providers.ts` reaproveita e amplia os conectores.
- `.env.example`, `vercel.json` e `scripts/test-portal*.mjs` registram a configuração e os testes.

## Homologação e evolução

- `npm run test:portal` cobre permissões, suspensão, revogação, gravação de leads e decisões de publicação com fixtures.
- `npm run test:portal-db` executa toda a cadeia de migrations e verifica chaves e políticas em banco PGlite descartável. Informe `NVHUB_PORTAL_TEST_LIBS` para um diretório já provisionado com PGlite e PGlite Socket.
- `npm run test:portal-browser` usa apenas `127.0.0.1` e credenciais exclusivamente sintéticas. Execute o banco com `--serve` e `NVHUB_PORTAL_TEST_LOCATOR` apontando para um arquivo novo. Inicie o app local com a URL desse arquivo, depois configure `NVHUB_PORTAL_TEST_ORIGIN` e `NVHUB_PORTAL_TEST_BROWSER`. O diretório de bibliotecas do teste deve incluir `playwright-core`.
- Valide provedores externos com contas autorizadas antes de liberar sincronização e envios a clientes reais. Para maior volume, alinhe frequência do agendamento, limites das APIs, histórico disponível e orçamento de execução.
- As notificações do cliente são consultadas no portal com preferência e marcação de leitura. A agência acompanha alterações em **Atividade do portal** e no histórico dos módulos administrativos. Entregas proativas por e-mail, notificações de comunicação livre, relatórios agendados, dados orgânicos e de GA4, domínios personalizados e uma política operacional de retenção e atendimento de solicitações LGPD são evoluções a homologar ou implementar.
- A prévia inicial apresenta a visão geral e o menu real do vínculo. A personalização de etapas permite renomear etapas do CRM compartilhado. A ingestão de novos tipos de mídia depende de suporte do cadastro administrativo. Privacidade de URLs antigas de terceiros depende do armazenamento de origem.

### Validação local de 7 de dezembro de 2026

- Build Webpack, TypeScript e lint executados. O lint apresentou dois avisos preexistentes em scripts de homologação e zero erros.
- No PGlite descartável, toda a cadeia de migrations executou com sucesso. As chaves compostas recusaram vínculos entre empresas e as tabelas do portal ficaram protegidas dos papéis da Data API.
- No Edge headless, o build abriu a 1.440 e 390 pixels. Foram verificados convite aceito, login, menu conforme o vínculo, bloqueio por URL e API, isolamento entre clientes de uma mesma agência e de agências distintas, alteração de lead visível no CRM, aprovação, relatório de resultados por serviço, CSV dos dois tipos de relatório, prévia e revogação que interrompe acesso de sessão anterior.
- As suítes validaram 120 cenários de segurança e 134 verificações dos conectores e da captura, além das regressões de catálogo, onboarding, atendimento, autenticação e portal por link. As APIs de anúncios foram simuladas. Entregabilidade de e-mail e sincronização com contas reais ainda dependem de homologação externa.

### Homologação de convite, recuperação e anúncios em 7 de dezembro de 2026

O build local executou em `127.0.0.1` com PGlite descartável, Edge headless e credenciais sintéticas. O transporte de teste interceptou as chamadas destinadas aos provedores e bloqueou a rede externa. Os resultados abaixo descrevem o comportamento do NV Hub nesse ambiente.

| Fluxo | Evidência |
| --- | --- |
| Convite | A agência gerou o link manual sem solicitação de entrega. O receptor local verificou destinatário, assunto e formato do link numa tentativa simulada e rejeitou a entrega. O portal manteve a opção de copiar o novo link. O convite renovado foi aceito. Nenhum convite saiu do laboratório. |
| Recuperação de senha | O receptor local capturou a mensagem com o link. A resposta na tela foi igual para conta interna, endereço desconhecido e conta do portal. Só a conta externa gerou mensagem. O token tinha validade de até 30 minutos. A senha anterior deixou de validar, a nova permitiu login, a sessão anterior foi revogada e o token usado foi recusado. |
| Meta Ads | A rota do cron gravou o histórico diário do cliente a partir de respostas simuladas. Foram conferidos campanhas, alcance e detalhamento de anúncios. O portal exibiu a campanha da conta autorizada. |
| Google Ads | A rota do cron executou a troca OAuth simulada, gravou o histórico e exibiu palavras-chave. Uma segunda conexão recebeu HTTP 429 simulado, registrou a espera e permaneceu sem histórico desse processamento. Uma chamada imediata ao cron não reprocessou as contas. |

Para repetir o laboratório no Windows, use o build local e execute `pwsh -NoProfile -File scripts/homologacao/run-portal-providers.ps1 -LibraryPath <node_modules-de-qa> -BrowserPath <executável-do-navegador>`. O diretório informado deve ter PGlite, PGlite Socket e `playwright-core`. O runner encerra os processos e remove a caixa local e os arquivos temporários ao finalizar.

A etapa externa está pendente. As consultas de metadados aos ambientes Preview e Development do projeto não encontraram variáveis configuradas. A etapa exige um ambiente com banco exclusivo, um remetente de teste habilitado no Resend, uma caixa controlada para recuperação, uma conta Meta separada com acesso de leitura e uma conta cliente na hierarquia de teste do Google Ads. A conta de teste do Google permite validar conexão e inventário. As métricas de veiculação podem vir vazias. [Contas de teste do Google Ads](https://developers.google.com/google-ads/api/docs/best-practices/test-accounts?hl=pt-br)

Na etapa externa, o convite continua restrito à geração do link até haver autorização de envio. Para o teste de recuperação, confira recebimento e uso do link na caixa de teste. Os endereços simulados do Resend ajudam a testar eventos do provedor. A prova de recebimento inclui abrir a mensagem na caixa controlada. [Endereços de teste do Resend](https://resend.com/changelog/sending-test-emails)
