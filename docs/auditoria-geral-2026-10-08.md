# Auditoria geral do NV Hub e plano de conclusão

Data: 08/10/2026. Prazo pretendido: 31/10/2026.

## 1. Diagnóstico executivo

O NV Hub tem uma interface extensa, um design system próprio e um núcleo operacional com persistência real. Ainda não está completo como o SaaS comercial e operacional descrito na landing page e no README.

O trabalho restante concentra-se em três frentes: migrar os módulos demonstrativos para o banco; corrigir autorização e consistência dos fluxos reais; implementar e homologar os conectores externos que entrarão na primeira versão.

Não atribuo um percentual de conclusão: quantidade de telas não mede quanto falta para entregar integrações, segurança e operação confiável. A avaliação útil é por fluxo e por critérios de aceite.

Esta entrega é uma auditoria e uma proposta de execução. Nenhuma correção funcional foi aplicada nesta análise.

## 2. Escopo e limites da verificação

- Inspeção de rotas, layouts, componentes centrais, store, tipos, ações de servidor, autenticação, tenancy, schema, migrations, seed, configurações, scripts e documentação.
- Base analisada: branch `main`, commit `575abea`. O Git estava limpo no início.
- Stack identificada: Next.js 16.2.9, React 19.2.4, TypeScript, Tailwind 4, Zustand, Prisma 6.19.3 e Better Auth 1.6.23; PostgreSQL.
- Guia de produção da versão instalada consultado em `node_modules/next/dist/docs/`, respeitando o AGENTS.md.
- Navegador: landing publicada, login, redirecionamento do dashboard sem sessão e proposta pública fictícia. Login e topo da landing inspecionados também em 390 × 844; login em desktop 1280 × 720.
- Não houve sessão autenticada disponível para testar CRUD real e isolamento entre duas contas. “Backend implementado” neste documento significa evidência no código, não homologação de todos os caminhos em produção.
- Não foram executados seed, migrations, pagamentos, assinaturas, alterações de usuários, deploy ou gravações em dados de negócio de produção.
- A migração para Supabase e a região Vercel `gru1` estão documentadas em `docs/supabase-migration-2026-09-29.md`; a configuração `vercel.json` confirma a região pretendida. O estado atual do painel de infraestrutura e os dados do banco não foram auditados ao vivo.

## 3. O que já está implementado

| Área | Evidência de implementação real | Limites atuais |
| --- | --- | --- |
| Login e sessão | Better Auth com adapter Prisma, login por e-mail/senha, logout, cookie e layouts autenticados | Recuperação de senha por e-mail não implementada; política de primeira senha incompleta entre os fluxos |
| Multiempresa | Organizations, memberships, organização ativa, filtros por tenant, suspensão e arquivamento | Permissões por papel e vínculos relacionais ainda precisam de correções; não considero o isolamento homologado |
| Clientes | Listar, cadastrar, editar, arquivar, restaurar, membros reais e logs; limite de clientes no cadastro | Responsável com fallback fictício; restauração não verifica limite; erros de consulta podem parecer lista vazia |
| Perfil do cliente | Cadastro, tarefas e histórico de alterações do cliente consultados no banco | Financeiro, onboarding e publicações dessa ficha não estão todos conectados às fontes reais |
| Tarefas | CRUD, responsável, cliente, prioridade, prazo, conclusão, reabertura, arquivamento, restauração e observações | Falta aplicar permissões de escrita por papel, limites do plano e endurecer validação de status/datas |
| Planner | Dia/semana/mês, agenda, busca, filtros, tarefas e publicações reais, abertura do registro e criação com data selecionada | Sem horários, capacidade ou arraste; homologação autenticada ainda necessária |
| Publicações | Cadastro, edição, arquivamento/restauração, imagem/carrossel, canais, link regenerável, aprovação e pedido de ajustes persistidos | Aprovação expirada/arquivada não bloqueada no servidor; upload e autorização precisam de correções |
| Empresas e usuários | Operador administra organizações, planos, features, usuários, papéis, resets e arquivamento/restauração | Cadastro empresarial perde campos apresentados no formulário; métricas e abas ainda têm fontes demonstrativas |
| Primeira senha | Tela e ação para troca obrigatória com hash e transação | Novo dono criado junto da empresa não recebe automaticamente a flag; ações de negócio não aplicam a exigência |
| UI | Tema claro/escuro, sidebar, menu mobile, tabelas, filtros, modais, estados de loading/vazio e componentes reutilizáveis | Não houve varredura visual completa de todas as rotas e breakpoints |
| Base técnica | Build, TypeScript, lint e teste do planner passam; índices, pooling documentado e medições por operação | Não há suíte de integração/E2E ou pipeline CI versionado identificado |

### Pontos positivos concretos

- `lib/data-mode.ts` usa banco como padrão e bloqueia o modo sandbox em produção.
- Ações operacionais existentes normalmente verificam sessão e organização; a administração exige operador no servidor.
- A resposta pública de aprovação usa seleção explícita de campos e um DTO próprio, reduzindo exposição de informações internas.
- Clientes, tarefas e publicações têm carregamento inicial no servidor, com consultas independentes em paralelo.
- O planner distingue falha na fonte de publicações de uma agenda realmente vazia.
- O modal reutilizável controla foco, Escape, retorno de foco e rolagem. CSS inclui suporte a movimento reduzido.
- Segredos locais e backups estão excluídos do Git; `.vercelignore` também exclui `.env*` e dumps.

## 4. Dados fictícios, simulações e módulos sem persistência

A massa fictícia principal está em `lib/store.ts`: empresas, integrações, lançamentos e recorrências financeiras, leads, equipe, clientes, propostas, contratos, cobranças, onboarding, publicações, tarefas e histórico.

**Distinção importante:** no modo database, `useTenantStore()` devolve listas vazias para muitos módulos ainda não migrados. Os dados de negócio do store não são persistidos no localStorage nesse modo, apenas a preferência da sidebar. As mutações demonstrativas continuam existindo e podem anunciar sucesso sem salvar no backend. Portanto, alguns problemas são telas vazias e operações descartadas, além de dados fictícios visíveis.

| Módulo/ação | Situação encontrada | O que falta |
| --- | --- | --- |
| Leads | Kanban/lista/filtros, notas, temperatura e conversão implementados no store; lista vazia em database | Models e ações reais, responsáveis reais, deduplicação e conversão transacional |
| Propostas internas | Formulário e itens no store; clientes/propostas vazios em database | Proposal/ProposalItem no banco, edição/versionamento, emissão e aceite público persistente |
| Proposta pública | Usa `useStore()` diretamente, independentemente do modo | Substituir a fonte fictícia por consulta segura e token; bloquear expiração no servidor |
| Contratos | Registros e botão de assinatura simulados no store | Persistência, versão do documento, fluxo de assinatura e integração real |
| Cobranças | Registros, PIX/URLs de exemplo e compensação simulada | Persistência, emissão real, eventos do provedor, conciliação e rastreabilidade |
| Financeiro | A pagar/receber, fluxo de caixa, relatórios e recorrências são demonstrações | Ledger real, pagamentos parciais, saldo inicial configurável, recorrência e exportação |
| Saldo financeiro | `saldoInicialSimulado = 25000` no dashboard financeiro e no fluxo de caixa | Saldo derivado de contas/movimentações ou saldo inicial informado explicitamente |
| CSV | `handleExportCSV()` apenas exibe mensagem de arquivo gravado | Gerar arquivo, iniciar download e validar conteúdo |
| Onboarding | Checklist e criação de recursos simulados no store | Models de onboarding/etapas, execução persistente e tratamento de falhas |
| Histórico global | `/historico` lê eventos do store e fica vazio em database | Consultar AuditLog real com filtros e paginação |
| Integrações | Asaas, ZapSign, ClickUp, Drive, Docs, WhatsApp, Meta e Google Ads simulados | Conectores no servidor, credenciais seguras, endpoints de webhook e homologação |
| Testar conexão | `setTimeout` + atualização do store; sucesso não representa consulta ao provedor | Fazer chamada real, distinguir erro/sucesso e registrar última validação |
| Configurações | Empresa, plano e tokens vêm do store demonstrativo | Usar contexto real, persistir configurações e aplicar autorização administrativa |
| Upgrade do plano | Alteração simulada do store; não existe assinatura SaaS real | Separar mudança administrativa de plano de contratação/assinatura e cobrança |
| Captura de demo | Formulário da landing mostra sucesso, limpa campos e fecha; não envia nem persiste | Endpoint/ação de captação e destino comercial confirmado |
| Consulta de CNPJ | `simulateCnpjSearch` contém base fictícia | Remover afirmação de consulta real ou implementar provedor; cadastro manual continua válido |
| Métricas do operador | Receita = preço fixo × empresas ativas; clientes/propostas são zero no modo database | Agregações reais e distinção entre receita estimada e recebida |
| Publicações no dashboard | `useTenantStore()` continua retornando publicações fictícias em database; dashboard não busca as reais | Usar fonte real e contexto do tenant em todos os consumidores |
| Responsável “Ana Silva” | Fallback no backend de clientes e no perfil de tarefas | Usuário autenticado/membro válido ou “Sem responsável”, conforme regra definida |

O schema possui 13 models e **não tem** Lead, Proposal, ProposalItem, Contract, Charge, Onboarding, FinancialEntry, FinancialRecurrence ou TenantIntegration. Campos/tipos no frontend não substituem essa persistência.

### Evidência direta na versão publicada

Em 08/10, `https://nvhub.vercel.app/proposta/p1` apresentou a proposta fictícia de “Power & Ponto” para “Alfa Tech Consultoria”, total de R$ 5.000, com controles de decisão comercial. Isso foi observado sem autenticação, sem aceitar ou recusar. A data de validade `2026-07-05` apareceu como 04/07/2026 no navegador, evidenciando também deslocamento de fuso na apresentação.

O bloqueio do modo sandbox em produção, sozinho, não remove os mocks quando uma página importa o store diretamente.

## 5. Correções que bloqueiam uma entrega confiável

### P0 — autorização, integridade e confiança

| ID | Problema e evidência | Correção e critério de aceite |
| --- | --- | --- |
| P0-01 | `validateTenantAccess` retorna papel, mas mutações de clientes/tarefas/publicações não exigem papel com permissão de escrita | Matriz owner/admin/member/viewer aplicada no servidor; viewer não cria, edita, arquiva ou restaura, mesmo invocando a ação diretamente |
| P0-02 | `approvePublicationByTokenAction` e `requestPublicationChangesByTokenAction` não validam expiração, arquivamento ou situação da organização | Validar token, validade, publicação, organização e transição de estado no servidor; rejeitar links expirados/arquivados e impedir alteração indevida de estados finais |
| P0-03 | `createRealPublication` grava `clientId` recebido sem verificar se o cliente pertence ao tenant. A atualização faz essa verificação | Validar vínculo no cadastro e na edição; conta da empresa A não associa publicações a cliente B |
| P0-04 | Mutações de publicações não aplicam o bloqueio da feature; arquivamento/restauração de clientes e tarefas também têm caminhos sem checagem da feature | Política de recurso centralizada e aplicada em toda ação; feature desabilitada bloqueia consulta e escrita conforme regra definida |
| P0-05 | Proposta pública e resumo de publicações ainda consomem mocks em produção; configurações usam empresa/integrações do store | Zero informação demonstrativa fora do ambiente de demonstração; tenant do cabeçalho coincide com todos os dados da tela |
| P0-06 | Landing e exportação anunciam sucesso sem realizar a operação | Sucesso somente depois de persistência/envio/download efetivo; falha visível e dados preservados para nova tentativa |
| P0-07 | `npm audit --omit=dev` sinalizou 9 pacotes na árvore de produção: 1 crítico, 7 altos e 1 moderado; Next 16.2.9 é o pacote classificado como crítico | Atualizar dependências com revisão de compatibilidade, investigar aplicabilidade dos advisories e repetir audit/build/lint/testes antes de publicar |

Essas conclusões vêm da inspeção de código. Não foi executada tentativa de exploração nem alteração de dados reais para demonstrá-las.

### Dependências: resultado da consulta ao npm

Pacotes sinalizados: `next` (crítico); `prisma`, `@prisma/config`, `deepmerge-ts`, `nanoid`, `postcss`, `sharp` e `source-map-js` (alto); `baseline-browser-mapping` (moderado). São nove pacotes sinalizados, não apenas nove advisories independentes: há múltiplos avisos associados ao Next e dependências com alertas herdados.

O npm propôs Next 16.4.0 como candidato de correção. Para Prisma, sugeriu 6.12.0, inferior à versão instalada; isso precisa de avaliação manual, não de aplicação automática de `npm audit fix --force`. O Prisma CLI está em dependencies e entra na árvore de produção auditada, embora sua exposição não seja a mesma de um endpoint da aplicação.

A versão 16.2.9 está nas faixas afetadas pelo [aviso oficial de DoS em Server Actions](https://github.com/vercel/next.js/security/advisories/GHSA-m99w-x7hq-7vfj) e pelo [aviso oficial de execução remota em next/og ImageResponse](https://github.com/vercel/next.js/security/advisories/GHSA-vcvr-r3jv-pc5j). A aplicação usa Server Actions, mas não foi identificado uso de ImageResponse. Outros avisos dependem de Windows no servidor, self-hosting, rewrites ou otimização de imagens; não se deve presumir que todos sejam exploráveis na Vercel. A classificação do audit exige atualização e análise de aplicabilidade, sem afirmar incidente ou exploração.

A primeira consulta restrita falhou por DNS; a repetição com acesso de rede autorizado retornou os resultados acima. Nenhum pacote foi atualizado nesta análise.

### P1 — funcionalidade e operação

1. **Upload incompatível com o limite atual.** A UI aceita imagem de até 1,5 MiB, converte para base64 e envia por Server Action. O Next instalado documenta limite padrão de corpo de 1 MB, e `next.config.ts` não o altera. Um arquivo permitido pela UI pode exceder esse limite antes de ser salvo. Migrar mídia para object storage com validação de tipo/tamanho no servidor e enviar apenas referências; evitar transportar base64 no JSON das listagens.
2. **Cadastro empresarial com perda de campos.** CNPJ, e-mail, telefone, segmento, cidade/UF, responsável e notas aparecem no formulário, mas o payload real e o model Organization não os persistem. `getRealOrganizations` devolve esses campos vazios. Persistir os campos realmente necessários e alinhar formulário/schema/DTO.
3. **Troca obrigatória de senha inconsistente.** `createRealOrganization` não define `mustChangePassword`; apenas outros fluxos o fazem. A exigência está no layout e não nas ações de negócio. Padronizar criação, reset e validação server-side; revogar sessões apropriadas após reset.
4. **Limites de plano incompletos.** O cadastro de cliente conta registros, mas a restauração não verifica limite. Cadastro de tarefas e usuários reais não aplica todos os limites anunciados. Tratar concorrência, restauração e downgrade, com fonte central para limites.
5. **Atualização e auditoria sem atomicidade.** Várias mutações operacionais gravam o registro e depois o log fora de transação. Se o log falhar, a UI pode receber erro apesar da gravação. Usar transações ou uma estratégia explícita de auditoria confiável e retentativa sem duplicação.
6. **Erros apresentados como vazio.** `getClients()` e `getRealPublications()` capturam exceções e devolvem `[]`. Diferenciar fonte indisponível de lista sem registros, seguindo o tratamento já implementado no planner.
7. **Sem paginação no backend.** Listagens carregam conjuntos inteiros, por vezes com observações e mídia. Adicionar paginação, busca/filtros no servidor e DTOs enxutos, antes de crescer o volume.
8. **Datas civis inconsistentes.** Planner e publicações têm helpers apropriados; propostas, contratos, cobranças e partes do dashboard ainda formatam `new Date('YYYY-MM-DD')` no fuso local. Centralizar datas civis e timestamps com semânticas distintas.
9. **Financeiro requer regras reais.** Usar representação monetária apropriada no banco, histórico de pagamentos parciais, saldo por conta, cancelamentos e reconciliação. Não promover os cálculos do sandbox sem definir essas regras.
10. **Sem recuperação autônoma de senha.** Existe reset administrativo, mas não envio de recuperação por e-mail configurado no auth. Definir provedor e fluxo, com expiração e revogação adequadas.
11. **AuditLog externo não representa o ator diretamente.** Aprovações externas usam um membro como FK, embora a ação esteja marcada como externa. Evoluir o schema para tipo de ator, usuário opcional e metadados seguros.
12. **Rate limit por instância.** O limitador em memória está presente e ajuda, mas não é global em serverless. Usar armazenamento compartilhado para limites que precisam resistir a múltiplas instâncias.
13. **Regras duplicadas.** Features, preços e limites estão repetidos no store, no contexto e nas telas. Starter aparece a R$ 149 na landing e R$ 199 no cálculo do operador. Centralizar após confirmação comercial; não alterar o preço por suposição.

## 6. Melhorias de UX, conteúdo, acessibilidade e aquisição

- Manter a identidade visual: a prioridade é completar os fluxos existentes.
- Simplificar o cabeçalho público no mobile. Em 390 px, login quebra em três linhas e o CTA de demonstração fica apertado/cortado na lateral.
- Identificar módulos indisponíveis com uma mensagem honesta sobre disponibilidade, em vez de deixar cadastro parecer funcional quando não existe persistência.
- Preservar formulários em falhas; mostrar feedback de salvamento e evitar `alert()` como padrão de produto.
- Adicionar nome acessível ao botão de mostrar senha, hoje sem texto/aria-label; associar mensagens de erro ao input com `aria-describedby` e estado inválido quando aplicável.
- Homologar teclado, foco, contraste e leitores de tela nos fluxos críticos. A base do modal é positiva, mas lint não certifica acessibilidade completa.
- Revisar textos da landing/README: há promessas de assinatura, cobrança, automação e links seguros que excedem o funcionamento atual. A FAQ também fala em autenticação futura apesar do login real existente.
- “Termos de Uso” e “Privacidade” são spans sem navegação. Criar documentos reais e rotas úteis; conteúdo deve refletir a operação e ser revisado pelo responsável.
- Confirmar domínio, contato e suporte anunciados. O domínio `nvhub.com.br` está no código, mas o endereço publicado observado é `nvhub.vercel.app`; não assumi que o domínio próprio está configurado.

### SEO, AEO/GEO e conteúdo público

- Há `lang="pt-BR"`, favicon, title/description globais e um H1 na landing publicada.
- Não foram encontrados robots, sitemap, llms.txt, Open Graph específico ou canonical configurado. A inspeção do DOM público confirmou ausência de canonical e imagem OG naquele carregamento.
- A landing retorna um spinner antes da montagem (`useMounted`), reduzindo o conteúdo HTML inicial útil. Renderizar o conteúdo público no servidor e manter ilhas interativas onde necessário.
- Criar metadados por página, OG e sitemap somente com páginas públicas reais. Definir a política de indexação do login, propostas e aprovações, mantendo conteúdo privado fora do sitemap e usando noindex nas páginas sensíveis.
- Robots e noindex não substituem autenticação/autorização.
- `llms.txt` é uma melhoria opcional de documentação pública; só deve resumir funcionalidades e URLs confirmadas. Não é requisito para operar o SaaS nem substitui as correções funcionais.
- Não foram criados robots/sitemap/llms nesta auditoria, pois o pedido é análise e a política de publicação/domínio precisa refletir o escopo final.

## 7. Arquitetura recomendada para concluir

1. **Fonte única para produção:** Prisma e ações/serviços de servidor. Zustand fica para preferências e demo explicitamente isolada.
2. **Política central de acesso:** sessão, tenant ativo, organização válida, primeira senha, papel, feature e limite de plano, aplicada no servidor.
3. **Persistência comercial:** Lead e suas interações; Proposal/ProposalItem/versões/aceite; Contract e eventos; Charge e pagamentos.
4. **Persistência operacional/financeira:** Onboarding e etapas, lançamentos/contas/pagamentos/recorrências, conexões externas e eventos recebidos.
5. **Integrações externas:** segredos no servidor e armazenamento protegido; chamadas reais, timeout, status, logs, identificadores externos e falhas visíveis.
6. **Webhooks e automações:** registro único do evento, processamento idempotente, fila/retentativa e recuperação operacional. Pagamento não pode criar duas cobranças ou dois onboardings ao ser reenviado.
7. **Mídia:** object storage com acesso apropriado; metadados e referências no banco, sem base64 nas listagens.
8. **Operação:** homologação separada, migrations versionadas, logs de falha, monitoramento, backup e teste de restauração; caminho de rollback documentado.

Autorização em Server Actions segue a orientação oficial do [Next.js sobre segurança de dados](https://nextjs.org/docs/app/guides/data-security). Para Asaas, persistência do evento, deduplicação e processamento assíncrono seguem a documentação oficial de [recebimento de webhooks](https://docs.asaas.com/docs/receba-eventos-do-asaas-no-seu-endpoint-de-webhook). Essas referências orientam a implementação proposta; não demonstram que os conectores já existem.

## 8. Plano para 31/10/2026

Há 23 dias corridos após a data desta auditoria. Este é um plano proposto, condicionado a disponibilidade diária de desenvolvimento, retorno rápido nas decisões e contas/credenciais de homologação prontas. Não é uma garantia de prazo.

**Recomendação: entregar 100% de uma versão 1 definida e homologada.** Implementar oito serviços externos, todos os módulos comerciais e novas features ao mesmo tempo deixa o prazo com risco alto. Se todas as integrações da landing forem obrigatórias em outubro, o cronograma precisa de capacidade adicional e homologação própria para cada provedor.

### Escopo recomendado da V1

- Clientes, tarefas/planner, publicações e empresas consolidados e seguros.
- Leads manuais, propostas com aceite público e contratos persistidos.
- Financeiro básico real, cobrança via Asaas e conciliação por webhook homologados.
- Onboarding real com templates, etapas e links manuais; automatizar somente o conector que for essencial à operação inicial.
- Histórico real, configurações reais, exportação efetiva, captura comercial e política de acesso consistente.
- Assinatura por ZapSign entra no escopo obrigatório se for condição para usar/vender o produto; deve ser priorizada junto dos contratos, substituindo outra integração opcional.
- Fica explicitamente fora desta V1 recomendada: sincronização Meta/Google Ads, WhatsApp automatizado, Google Docs e conexão simultânea de Drive e ClickUp, salvo replanejamento de capacidade.
- Nenhum recurso adiado deve ser anunciado como disponível ou apresentar botão de sucesso fictício.

| Período | Foco | Entrega verificável |
| --- | --- | --- |
| 08–11/10 | Dependências, P0, fontes reais, permissões, links públicos, mídia e escopo | Atualização validada; viewer bloqueado; link expirado recusado no servidor; ausência de mocks em produção; escopo e provedores obrigatórios definidos |
| 12–16/10 | Leads, propostas, contratos e cadastro empresarial | Lead → cliente → proposta → aceite funciona em outro navegador e persiste; campos empresariais preservados; contrato rastreável |
| 17–22/10 | Financeiro e Asaas; assinatura se obrigatória | Cobrança/estado de pagamento reais; webhook repetido não duplica efeito; saldo/relatórios/CSV conferidos |
| 23–26/10 | Onboarding, histórico, configurações e notificações essenciais | Onboarding persiste; responsável acompanha etapas e falhas; histórico mostra eventos reais; conectores obrigatórios homologados |
| 27–29/10 | Homologação com duas organizações e operação piloto | Testes de permissão/isolamento, datas, mobile, erros, upload, backup e fluxo comercial completo passam |
| 30–31/10 | Correções finais e entrega | Regressão, documentação, monitoramento, restore/rollback comprovados e decisão de publicação |

### Dependências que precisam estar resolvidas no início

- O produto será vendido para terceiros já em outubro ou usado primeiro na própria operação? O plano acima assume intenção de SaaS comercial, com implantação inicial controlada.
- Quais conectores são indispensáveis para o primeiro cliente: Asaas, ZapSign, Drive ou ClickUp? Os demais não devem bloquear a V1.
- Qual tabela real de preços, limites e permissões será usada? Há divergência de preço do Starter.
- Contas de homologação/produção, domínio, e-mail transacional e modelos de contrato/proposta precisam existir antes de homologar as integrações correspondentes.
- Definir se a assinatura da própria NV Hub será contratada/cobrada automaticamente já na V1 ou administrada pela equipe. Isso é um fluxo diferente da cobrança dos clientes de cada tenant.

São decisões de escopo e dependências futuras, não pedidos de credenciais neste relatório.

## 9. Features novas sugeridas

| Feature | Valor para o negócio | Prioridade sugerida |
| --- | --- | --- |
| Lembretes de follow-up e vencimento | Leads sem retorno, propostas perto de vencer, aprovações pendentes e tarefas atrasadas deixam de depender da memória da equipe | Primeira evolução após fontes reais; versão simples pode entrar em outubro se houver margem |
| Templates de proposta, tarefas e onboarding | Reduz cadastro repetitivo e padroniza entregas por serviço contratado | Alto valor; templates de onboarding fazem sentido na V1 |
| Portal consolidado do cliente | Cliente acompanha aprovações, documentos, cobranças e entregas em um único lugar | Após V1; reaproveitar componentes e definir escopo seguro de acesso |
| Histórico de versões de criativos | Comparar revisões, preservar comentários e saber exatamente qual peça foi aprovada | Após estabilizar aprovação; não confundir com o comentário único atual |
| Central de falhas de integração | Mostrar status, última execução, motivo da falha e reprocessamento seguro | Parte essencial quando automações reais entrarem |
| Rentabilidade por cliente | Cruzar receita, inadimplência, custos e esforço para mostrar margem por contrato | Após financeiro confiável e coleta de esforço/custos |
| Capacidade da equipe no planner | Carga por responsável, esforço estimado e reagendamento por arraste | Após V1; demanda campos/regras além das datas atuais |
| Importação de clientes e leads | Acelera implantação e evita digitação de uma base existente | Após persistência e deduplicação; exportação simples pode vir antes |

Não recomendo iniciar IA generativa, aplicativo nativo ou dashboards adicionais antes de completar os fluxos existentes. Eles ampliariam o escopo sem resolver a principal lacuna atual.

## 10. Critério objetivo de “100% concluído”

- [ ] Cada módulo incluído na V1 tem fonte real, persistência, validação no servidor e estados de erro/carregamento/vazio.
- [ ] Nenhum mock, saldo inventado, responsável fictício ou sucesso simulado aparece em produção.
- [ ] Cadastro e edição permanecem corretos após reload, logout/login e abertura em outro dispositivo.
- [ ] Viewer não escreve; usuário A não lê ou associa registros do tenant B; suspensão e feature desabilitada são respeitadas.
- [ ] Link público válido funciona fora da conta; expirado/revogado/arquivado é recusado no servidor; estados finais seguem regra definida.
- [ ] Eventos externos repetidos, atrasados ou fora de ordem não duplicam efeitos e têm tratamento operacional.
- [ ] Valores, pagamentos parciais, vencimentos e datas civis batem com exemplos de homologação aprovados.
- [ ] Limites são aplicados em criação, restauração, concorrência e troca de plano, conforme a política escolhida.
- [ ] Upload funciona dentro do limite anunciado e usa armazenamento apropriado.
- [ ] Fluxo comercial da V1 termina em contrato/cobrança/onboarding reais, sem uma etapa simulada no meio.
- [ ] Formulário comercial, exportações e links de termos/privacidade cumprem sua função.
- [ ] Testes de integração/E2E críticos passam, além de build, lint e TypeScript.
- [ ] Alertas de dependências foram corrigidos ou têm aplicabilidade/mitigação formalmente registrada; nenhum crítico aplicável fica pendente.
- [ ] Login, navegação, formulários e aprovações são homologados em desktop/mobile e por teclado.
- [ ] Ambiente de homologação, migrations, backup/restauração, monitoramento e rollback estão documentados e verificados.
- [ ] Conteúdo comercial e documentação descrevem a versão entregue; recursos futuros ficam identificados como futuros.

## 11. Verificações executadas nesta auditoria

| Verificação | Resultado |
| --- | --- |
| `npx tsc --noEmit` | Passou |
| `npm run lint` | Passou, sem diagnósticos retornados |
| `node scripts/test-planner.mjs` | Passou, fuso America/Sao_Paulo |
| `npm run build` | Passou: Prisma gerado, compilação/TypeScript/prerender concluídos e rotas listadas |
| Build na primeira tentativa restrita | Falhou por EPERM em node_modules/@prisma/client; repetido com acesso autorizado e concluído |
| Landing publicada | Carregou; conteúdo e estrutura inspecionados |
| `/dashboard` sem sessão | Redirecionou para `/login?redirect=%2Fdashboard` |
| `/proposta/p1` publicada | Mostrou dados fictícios; nenhuma decisão comercial foi enviada |
| Login desktop/mobile | Layout observado em 1280 × 720 e 390 × 844 |
| Landing mobile | Cabeçalho apertado/quebrado observado em 390 × 844 |
| Metadados da landing | Um H1 e descrição presentes; canonical e OG image não encontrados no DOM inspecionado |
| `npm audit --omit=dev --json` | Consulta concluída: 9 pacotes sinalizados, sendo 1 crítico, 7 altos e 1 moderado; correções pendentes |

Não executados: CRUD autenticado completo, testes de dois tenants, pagamentos/assinaturas/webhooks reais, carga, Lighthouse/Core Web Vitals, auditoria completa de contraste/leitor de tela, validação de backup/restore e revisão ao vivo do banco/infra. As alegações históricas nos documentos existentes não foram tratadas como testes executados hoje.

## 12. Referências de implementação

- [Modo database/sandbox](<E:/0. Projetos/NV-Hub/lib/data-mode.ts:20>)
- [Store e fontes por modo](<E:/0. Projetos/NV-Hub/lib/store.ts:3499>)
- [Modelos persistidos](<E:/0. Projetos/NV-Hub/prisma/schema.prisma:13>)
- [Autorização por tenant](<E:/0. Projetos/NV-Hub/lib/tenant.ts:113>)
- [Ações de clientes](<E:/0. Projetos/NV-Hub/app/clientes/actions.ts:98>)
- [Ações de tarefas](<E:/0. Projetos/NV-Hub/app/tarefas/actions.ts:141>)
- [Cadastro de publicação](<E:/0. Projetos/NV-Hub/app/publicacoes/actions.ts:276>)
- [Aprovação pública no servidor](<E:/0. Projetos/NV-Hub/app/publicacoes/actions.ts:381>)
- [Upload de imagem](<E:/0. Projetos/NV-Hub/app/publicacoes/PublicacoesView.tsx:278>)
- [Proposta pública demonstrativa](<E:/0. Projetos/NV-Hub/app/proposta/[id]/page.tsx:1>)
- [Dashboard com fontes mistas](<E:/0. Projetos/NV-Hub/app/dashboard/DashboardPageClient.tsx:173>)
- [Configurações demonstrativas](<E:/0. Projetos/NV-Hub/app/configuracoes/page.tsx:52>)
- [Exportação financeira simulada](<E:/0. Projetos/NV-Hub/components/financial/reports-tab.tsx:68>)
- [Captação comercial sem envio](<E:/0. Projetos/NV-Hub/app/page.tsx:151>)
- [Administração real de empresas](<E:/0. Projetos/NV-Hub/app/empresas/actions.ts:156>)
- [Migração Supabase documentada](<E:/0. Projetos/NV-Hub/docs/supabase-migration-2026-09-29.md:1>)

Arquivo novo desta entrega: `docs/auditoria-geral-2026-10-08.md`. Código da aplicação e dados de negócio preservados.
