# NV Hub — implementação do Prompt 01

Data: 08/10/2026. Base inspecionada: `main`, commit `575abea`. Alterações locais, sem commit, push, merge, deploy ou operação em banco real.

## Resumo executivo

A rodada implementou autorização central para os três módulos persistidos, isolamento de relacionamentos, proteção da aprovação pública, separação do sandbox, bloqueio de sucessos fictícios e troca obrigatória de senhas temporárias no servidor. Next e ESLint Next passaram de 16.2.9 para 16.4.0, mantendo React 19.2.4 e Prisma 6.19.3.

**Não está liberado para publicar sem homologação.** A auditoria de decisões externas depende da migration preparada, ainda não executada. Persistem 8 alertas altos do npm, ligados a duas cadeias transitivas. Não há alertas críticos no lockfile atualizado. Testes locais não substituem validação com PostgreSQL, Supabase e Vercel reais.

## Diagnóstico confirmado antes da edição

- `AGENTS.md` lido integralmente. Documentação instalada do Next consultada, incluindo segurança de dados e limite de corpo das Server Actions. Opções de Better Auth conferidas nos tipos instalados e na documentação oficial.
- Git permanecia na base auditada. A única alteração anterior era o relatório `auditoria-geral-2026-10-08.md`, preservado.
- PostgreSQL já atendia autenticação, organizações, membros, flags, clientes, tarefas, notas, publicações e auditoria.
- Leads, propostas, contratos, cobranças, onboarding, financeiro, configurações de conectores e histórico geral continuavam demonstrativos. O perfil do cliente e o painel do operador também misturavam consultas reais com subseções demonstrativas.
- Verificados os sete caminhos P0: Viewer conseguia alcançar escritas, arquivar/restaurar escapava de flags, cadastro de publicação aceitava cliente alheio, links públicos não validavam validade/estado, dashboard/proposta pública usavam mocks, havia sucessos sem persistência e dependências vulneráveis.
- Schema tinha 13 modelos e 8 migrations anteriores. Nenhuma tabela comercial nova foi criada nesta rodada.

Plano apresentado antes das alterações: centralizar autorização/features, corrigir relações e aprovação pública, separar demonstrações, estabilizar senhas/dependências, testar com fixtures isoladas e documentar pré-requisitos de infraestrutura.

## Resultado dos P0

| Item | Implementação | Situação e validação |
|---|---|---|
| P0-01 — escrita | Política compartilhada de membership, organização ativa, primeira senha, papel conhecido e feature. Owner/Admin/Member escrevem; Viewer consulta. | Implementado localmente; testes das mutações diretas de clientes, tarefas e publicações. |
| P0-02 — aprovação pública | Formato e correspondência exata do token, prazo de 24h, organização/feature ativa, não arquivada, transição a partir de `pending_approval`, reenvio idempotente, atualização condicional e transação Serializable com até 3 tentativas em P2034. | Implementado; **depende da migration de autor externo e de homologação PostgreSQL**. |
| P0-03 — tenant | Cliente da publicação consultado no tenant, rótulos canonicalizados pelo banco, responsáveis resolvidos entre membros da mesma organização; nomes ambíguos recusados. IDs de registros permanecem limitados ao tenant. | Implementado; testes usam organizações A e B. |
| P0-04 — flags/limites | Mesma política em leitura/criação/edição/arquivo/restauração; contexto efetivo e controles de escrita na UI. Limite de clientes checado dentro de transação Serializable, também ao restaurar/reativar. | Implementado para os módulos reais. Divergências comerciais abaixo mantidas/documentadas. |
| P0-05 — mocks | Store inicial vazio no modo real; comandos de negócio demonstrativos recusados; páginas comerciais separadas em `SandboxPage`; dashboard consulta publicações reais; proposta fictícia retorna 404. | Implementado; fixtures verificam isolamento e bloqueio do sandbox em produção. |
| P0-06 — falsos sucessos | Envio comercial desabilitado com explicação; configurações/integrações sem backend indisponíveis; CSV não anuncia arquivo no modo real; reenvio de convite informa indisponibilidade. | Implementado. Campos do cadastro de organização sem coluna correspondente ficam desabilitados; submissões reais preservam formulário quando falham. |
| P0-07 — dependências | Next e eslint-config-next 16.4.0; atualização compatível das transitivas após dry-run; sem `--force`, downgrade ou nova dependência de aplicação. | Críticos removidos; **8 altos remanescentes**, mitigação documentada abaixo. |

### Política de acesso efetiva

- Recursos do tenant exigem sessão válida, usuário existente sem troca de senha pendente, organização ativa e não arquivada e vínculo com papel conhecido.
- Operador de plataforma pode simular a organização selecionada na sessão. A simulação não ignora suspensão, arquivamento, flags ou primeira senha. Logs de mutação dos três módulos marcam `SIMULACAO_OPERADOR`.
- Administração global usa `validatePlatformOperatorAccess`, separada da autorização de tenant. Seleção de organização para simulação verifica que ela está ativa.
- As APIs genéricas de organização do Better Auth ficam bloqueadas; somente `POST /organization/set-active` passa após validação. A administração usa as actions auditadas existentes. O código atual não consumia as consultas genéricas bloqueadas.
- Cadastro público por senha e criação livre de organizações pelo plugin foram desabilitados. Provisionamento interno permanece no painel do operador.
- Consultas de um módulo desabilitado falham explicitamente; páginas mostram indisponibilidade. Listagem de membros serve como apoio aos módulos habilitados, sem conceder escrita. Tarefas continuam carregando quando clientes estão desabilitados, com seletor de cliente vazio.
- Features configuradas no banco foram preservadas. Recursos ainda sem backend são ocultados no contexto **efetivo** do modo real, mesmo se sua flag comercial estiver ligada. O painel administrativo explica essa diferença.

### Aprovação pública e auditoria

- Tokens novos contêm 192 bits aleatórios e timestamp. Tokens históricos no formato anterior e UUID seguem aceitos se existirem no banco e estiverem no prazo. Possuir um token válido continua sendo a autorização externa; não foi introduzida exigência de login.
- A validade é validada no servidor. O relógio do navegador serve apenas à apresentação.
- Decisão repetida idêntica retorna sucesso sem nova escrita/log. Decisão diferente após estado final é recusada.
- Editar conteúdo, restaurar ou renovar gera token novo, revogando o anterior. Renovação reabre explicitamente a aprovação pendente e limpa o comentário anterior. Arquivamento bloqueia o token imediatamente.
- Decisão e log são atômicos. Falha no log desfaz a decisão. Não são registrados token, feedback, IP ou nome de cliente na mensagem do log externo.
- Autor externo usa `AuditLog.userId = null` e ações `PUBLIC_APPROVAL_*_EXTERNAL`, sem atribuição a um membro fictício. **Identidade externa não é verificada pelo link**; o log indica origem externa, não prova identidade civil do aprovador.

### Limites preservados e divergências

Clientes: Starter 3, Pro 30, Enterprise 99999, sem alteração de preço ou franquia. Criação e restauração/reativação respeitam a contagem dentro da transação; atualização de cliente já ativo não exige vaga adicional.

O sandbox/landing também citam usuários 2/5/99999, propostas 5/50/99999 e tarefas 10/99999/99999. O backend anterior não aplicava essas franquias em todos os caminhos. Não foi criada uma regra comercial nova por suposição. Antes de comercializar SaaS, definir formalmente quais limites contam registros ativos, arquivados e convites e implementar quotas dos módulos novos. Enterprise continua usando o sentinela existente, não um infinito real.

## Correções adicionais

- Organização e usuário novos recebem `mustChangePassword = true`. Novo usuário administrativo também. Reset administrativo exige troca e revoga todas as sessões do usuário; o parâmetro antigo de opt-out foi mantido somente por compatibilidade de chamada.
- Troca inicial exige conta credential existente, atualiza senha/flag/data e revoga outras sessões na mesma transação. Preserva a sessão que concluiu a troca. Usuário sem membership não gera log com organização inventada.
- Guard de tenant e guard de operador conferem a primeira senha no banco; mutações genéricas da API de autenticação também são bloqueadas enquanto pendente. O layout direciona ao primeiro acesso antes de carregar o contexto operacional.
- Escritas de clientes, tarefas, notas e publicações agora gravam auditoria na mesma transação. Erros operacionais registram somente identificador fixo da operação e código Prisma permitido, sem mensagem/stack do driver.
- Falhas na leitura de clientes/publicações deixam de retornar lista vazia silenciosamente; contexto não converte erro de autorização em ausência de dados. Há boundary de erro e alerta de recarga de tarefas. Aprovação pública diferencia falha conhecida do driver de link indisponível.
- Fallback `Ana Silva` removido das leituras/escritas reais e inicializações reais dos formulários. O nome permanece apenas nas demonstrações.
- Datas de tarefa/publicação são validadas como dias civis `AAAA-MM-DD`; prazo de hoje não é marcado atrasado pelo horário UTC. Representação de tarefa no banco continua UTC à meia-noite, sem alteração de tipo.
- Upload permanece sujeito ao limite padrão de 1 MB da Server Action. A UI aceita PNG/JPG/WEBP até 500 KB; base64 de imagem única não é enviado em duplicidade. O servidor valida mídia/tamanho e recusa SVG/data URLs incompatíveis. Limite agregado também é conferido. Storage não foi implementado; URLs externas continuam disponíveis e uploads ainda são base64 no PostgreSQL.
- Métricas de clientes/tarefas no painel do operador vêm de contagens reais; propostas e consultas não implementadas exibem indisponibilidade. Geração da senha temporária de organização usa Web Crypto.
- Cadastro estendido de empresa (CNPJ, telefone, segmento, cidade, observações, data informada) continua sem schema. Campos sem persistência ficam desabilitados no modo real. Estados Trial/Pendente não representáveis no schema também ficam indisponíveis no cadastro real. Responsável inicial auxilia o preenchimento do usuário administrativo; não cria coluna de contato na organização.

## Dependências e advisories

| Medição npm audit | Críticos | Altos | Moderados | Total |
|---|---:|---:|---:|---:|
| Antes, consulta fresca | 1 | 15 | 1 | 17 |
| Depois, árvore completa | 0 | 8 | 0 | 8 |
| Depois, `--omit=dev` | 0 | 3 | 0 | 3 |

Arquivos brutos: `npm-audit-before-2026-10-08.json`, `npm-audit-after-2026-10-08.json` e `npm-audit-production-2026-10-08.json`. Totais contam pacotes afetados; **8 alertas não representam 8 falhas independentes**.

Atualizações: Next/eslint-config-next 16.2.9 → 16.4.0; baseline-browser-mapping 2.10.36 → 2.11.28; brace-expansion 1.1.15 → 1.1.21 e 5.0.6 → 5.0.12; browserslist 4.28.2 → 4.29.3; js-yaml 4.2.0 → 4.3.2; source-map-js 1.2.1 → 1.2.2, além das transitivas relacionadas registradas no lockfile. React e Prisma preservados. Nenhuma instalação de versão principal nova.

O audit inicial incluía advisories de Next em Server Actions, imagens, SSRF, cache, Windows e `next/og`. O código não usa `ImageResponse` com entrada externa, mas não se assumiu isso como substituto da atualização. [Advisory oficial de next/og](https://github.com/vercel/next.js/security/advisories/GHSA-vcvr-r3jv-pc5j).

Remanescentes:

1. `deepmerge-ts 7.1.5` → `@prisma/config 6.19.3` → `prisma 6.19.3`: esgotamento de pilha com grafos recursivos. O pacote Prisma aparece também em `--omit=dev` por relações peerOptional de Prisma Client/Better Auth; não foi declarado como desaparecido em produção. Não foi encontrada entrada de usuário encaminhada a merge de grafos/configurações Prisma; JSON comum não cria referências cíclicas. Mitigação: configuração versionada e confiável, não executar CLI/migrations com arquivos externos. Atualizar a cadeia em tarefa própria com compatibilidade validada; não forçar deepmerge 8 nem aceitar o downgrade Prisma 6.12 sugerido pelo audit. [Advisory do mantenedor](https://github.com/RebeccaStevens/deepmerge-ts/security/advisories/GHSA-ggr8-5vv4-36mx).
2. `braces 3.0.3` → `micromatch` → `fast-glob` → `@next/eslint-plugin-next` → `eslint-config-next`: esgotamento de pilha em padrões aninhados. Caminho de lint/desenvolvimento; não aparece no audit omit-dev. Mitigação: padrões/configuração do lint confiáveis, CI sem padrões arbitrários enviados por usuários. Não aplicado o downgrade ESLint Next 14 sugerido pelo audit. [Advisory npm/GitHub](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm).

Risco residual permanece aceito apenas para esta revisão local, **não equivale a aprovação de risco de produção**. Reavaliar versões corrigidas antes do deploy.

## Migration preparada e ordem de homologação

Arquivo: `prisma/migrations/20261008120000_external_audit_actor/migration.sql`. Único comando: remover `NOT NULL` de `audit_log.userId`. Schema e leituras correspondentes aceitam `User?`. Não apaga linhas, não altera IDs nem cria usuário de sistema fictício. **Não foi executado `migrate deploy`, `migrate dev`, `db push` ou seed.**

Antes de publicar:

1. Criar/confirmar ambiente de homologação isolado, backup e acesso administrativo correto. Usar duas organizações e usuários sintéticos; não duplicar dados pessoais desnecessariamente.
2. Conferir conexão direta/Session Pooler da homologação e histórico das 8 migrations anteriores. Revisar/aplicar a migration preparada somente no ambiente autorizado.
3. Reproduzir aprovação válida, expirado, arquivo, renovação, duas decisões simultâneas, rollback de log, Viewer e primeira senha sobre PostgreSQL real. O teste de concorrência atual usa I/O simulado com transações serializadas, não comprova o comportamento de locks/retries do servidor Supabase.
4. Testar rollout com código novo + schema migrado. **Com schema antigo, a inserção de autor nulo falha e a decisão pública é revertida**; não publicar essa combinação.
5. Após aprovação explícita de entrega, planejar migration/deploy de produção e smoke com contas de teste. Nenhuma dessas ações externas está feita nesta rodada.

Rollback de código pode manter a coluna nullable; não restaurar NOT NULL enquanto existirem logs externos. Não excluir esses logs para forçar rollback. Preservar o dump histórico apenas como evidência; ele não substitui backup atual do Supabase.

## Supabase e Vercel: prontidão

- Código: PostgreSQL Prisma 6, singleton de Prisma Client, `DATABASE_URL` de runtime e `DIRECT_URL` de migrations separados. `vercel.json` mantém `gru1`.
- `.env.example` documenta Transaction Pooler 6543 com `pgbouncer=true`, `connection_limit=1` e SSL para produção; conexão direta/Session Pooler 5432 para migrations. Esses exemplos não alteraram credenciais locais.
- `scripts/check-db-config.mjs` inspeciona apenas formato/configuração e omite os valores. Não abre conexão.
- Inspeção local atual: `DATABASE_URL` aponta a outro endpoint, porta 51246, sem SSL/pgbouncer/connection_limit explícitos; `DIRECT_URL` ausente. Não se confirmou o provedor desse endpoint por conexão. As variáveis auxiliares `SUPABASE_DATABASE_URL` (6543, SSL obrigatório, pooling e conexão única) e `SUPABASE_DIRECT_URL` (5432, SSL obrigatório) possuem formato compatível.
- Variáveis `SUPABASE_*` não são automaticamente consumidas pelo schema. **O ambiente local não foi declarado pronto para migrations.** Nenhuma variável real foi alterada e nenhum comando foi apontado ao banco real.
- A documentação de 29/09 relata corte e verificação em produção no Supabase. Painéis/variáveis/deployment atuais de Supabase e Vercel não foram acessados nesta rodada; situação atual de SSL, backups, PITR, permissões e região efetivamente executada depende de conferência manual.
- Dump histórico `backups/railway-cutover-final-20260929.dump` existe localmente. Não foi restaurado nem usado para atestar backup atual do Supabase. Exigir backup atual e ensaio de restore em ambiente descartável antes da entrega.
- Separar projetos/URLs/segredos de homologação e produção; revisar Preview/Production na Vercel. Não usar Railway histórica como destino de teste ou rollback sem reconciliar novas gravações.

Referências: [Supabase/Prisma](https://supabase.com/docs/guides/database/prisma), [conexões PostgreSQL](https://supabase.com/docs/guides/database/connecting-to-postgres), `docs/supabase-migration-2026-09-29.md`.

## Testes e evidências

| Verificação | Resultado |
|---|---|
| `node node_modules/typescript/bin/tsc --noEmit` | Passou |
| `npm run lint` | Passou sem erros/avisos na verificação final |
| `npm run build` | Passou em Next 16.4.0; gera Prisma Client, não aplica migration |
| `npm run test:planner` | Passou em America/Sao_Paulo |
| `npm run test:security` | 49 cenários aprovados |
| `prisma validate` | Schema válido; URLs sintéticas temporárias apenas no processo de validação |
| `npm audit` completo e omit-dev | Executados; resultados acima, saída não zero devido aos remanescentes |
| `node scripts/check-db-config.mjs` | Executado sem conexão e sem impressão de credenciais |
| HTTP do build local | Landing/login 200; áreas internas sem cookie 307/login; `/proposta/p1` 404; sessão anônima `null`; organização pública 403; signup sem dados válidos 400 |
| Navegador local, modal de agendamento | Aviso de indisponibilidade e botão “Solicitar Contato Comercial” desabilitado confirmados |

As fixtures executam os módulos reais de tenant, contexto, autorização, actions, primeira senha e políticas; substituem Prisma, sessão, headers, hash e timing. Não carregam `.env`, não criam PrismaClient e não acessam dados reais. Verificam fluxos autorizados de Owner/Admin/Member e cobrem todos os mínimos pedidos e também concorrência simulada, limite da última vaga, autor externo, renovação/edição/restauração revogando links, enums/datas manipulados, API genérica, upload e logs sem segredos. Não são testes E2E autenticados nem teste de carga.

Houve tentativas iniciais de build/start bloqueadas por permissões locais (`EPERM`/SWC). Foram repetidas com autorização do ambiente e passaram; não se removeu proteção do projeto. Erros iniciais de tipos/JSX durante a implementação foram corrigidos antes das verificações finais.

**Não executados:** migrations/restore/seed, login com credenciais reais, testes autenticados em Supabase/Vercel, teste de carga, validação de backups/PITR atuais e uma auditoria visual completa em todos os breakpoints. A identidade visual existente foi preservada; SEO/AEO e arquivos de crawler não fazem parte deste Prompt 01 e não foram alterados.

## Inventário de alterações

- Políticas e serviços pequenos reutilizados: `lib/authorization.ts`, `organization-policy.ts`, `client-limit.ts`, `transaction.ts`, `publication-approval.ts`, `action-errors.ts`, `civil-date.ts`, `demo-isolation.ts`.
- Sessão/contexto/auth: `lib/tenant.ts`, `tenant-context-actions.ts`, `auth.ts`, `data-mode.ts`, `store.ts`, `app/api/auth/[...better-auth]/route.ts`, `app/primeiro-acesso/actions.ts`, layout do dashboard.
- Módulos reais: actions/páginas/componentes de clientes, perfil, tarefas, publicações, aprovação pública, dashboard e administração de empresas; componentes de calendário/planner; hook de permissão de escrita.
- Módulos indisponíveis: páginas server wrappers e arquivos `SandboxPage.tsx` em leads, propostas, contratos, cobranças, onboarding, financeiro, histórico, configurações e proposta pública. Componentes demonstrativos preservados; não foram apagados.
- UX de erro/indisponibilidade: `app/error.tsx`, `components/module-unavailable.tsx`, avisos nos formulários e painéis; exportador financeiro guardado; landing sem envio fictício.
- Banco: schema e migration nullable de auditoria externa, apenas preparados.
- Ferramentas: `package.json`, `package-lock.json`, `.env.example`, scripts de teste/inspeção e relatórios npm. Relatório de auditoria anterior preservado.

## Próximas etapas / Prompt 02

A base pode orientar o desenvolvimento do Prompt 02, mas não comprova operação 100% pronta. Priorizar homologação da autorização e migration, resolver configuração local e reavaliar vulnerabilidades remanescentes antes de publicar.

Para os próximos módulos, reutilizar a sessão, guard de tenant/feature, resolução de relacionamentos, política de erros, transações com auditoria e datas civis existentes. Cada tabela nova deve carregar `organizationId`, índices e consultas com escopo; nenhuma abstração comercial genérica foi criada antecipadamente.

Decisões ainda necessárias: schema de leads/propostas/contratos/cobranças/onboarding/financeiro, cadastro estendido de organização, quotas comerciais completas, storage com URLs assinadas, política de retenção de auditoria e rate limit compartilhado entre instâncias. O rate limit atual em memória não é global na Vercel. Responsáveis de clientes/publicações ainda são armazenados por nome; migração futura para FK deve preservar histórico e ter backfill revisado. Não houve ampliação de schema/storage além da migration simples descrita.

### Dependências arquiteturais para os módulos futuros

| Próximo módulo | Reutilizar | Preparar antes de ativar |
|---|---|---|
| Leads/CRM e propostas | Tenant, responsáveis, clientes, features, datas e auditoria | Schema real, conversão idempotente e snapshots dos valores da proposta; aceite público com token revogável e escopo mínimo |
| Contratos | Proposta persistida, auditoria externa e autorização | Versão imutável do documento, evidências de aceite/assinatura e reconciliação com provedor |
| Financeiro e Asaas | Clientes reais, quotas definidas, transações | Valores em unidade monetária precisa, contas externas vinculadas ao tenant, reconciliação e eventos de webhook deduplicados |
| Onboarding, Drive e ClickUp | Cliente/contrato reais e tarefas | Jobs persistidos, chave idempotente por operação externa, retentativas com limite e compensação de falhas parciais |
| Meta Ads e Google Ads | CRM real e autorização | Consentimento e escopos OAuth mínimos, credenciais protegidas no servidor e vínculo conta externa → tenant validado |
| Portal do cliente | Aprovação pública restrita e políticas de leitura | Identidade externa separada de Member interno, escopo por cliente e nenhuma exposição de dados administrativos |
| Assinaturas SaaS/checkout | Organização, features e limites centralizados | Catálogo comercial aprovado, estado de assinatura persistido, webhook assinado/idempotente e bloqueio consistente de inadimplência |

Credenciais de conectores deverão ficar em cofre/criptografia no servidor, com acesso por tenant, rotação e revogação; nunca em Zustand/localStorage. Webhooks deverão validar assinatura e deduplicar por provedor/conta/evento; o tenant virá da conta externa previamente vinculada, não de um `organizationId` confiado ao corpo recebido. Efeitos externos devem usar outbox/jobs persistidos, com retentativa e observabilidade, sem manter uma transação PostgreSQL aberta durante chamadas de rede. Notificações precisam de status de envio e consentimentos; não podem anunciar envio antes de sua confirmação. Essas são recomendações de projeto, sem integrações ou filas implementadas nesta rodada.

Para substituir base64: planejar bucket privado, caminhos `organizationId/publicationId/assetId`, metadados no banco, URLs assinadas curtas, validação de tamanho/tipo no servidor e limpeza de uploads órfãos. Testes de homologação deverão verificar acesso cruzado entre tenants, URL expirada, MIME incompatível, falha no upload, rollback de metadados e remoção/retensão autorizada. O limite atual foi corrigido sem essa migração; os testes de storage ficam previstos até a escolha/configuração do serviço.

Critério de fechamento desta rodada: código local verificável e documentado, sem alegação de deploy concluído, sem dados fictícios operacionais no modo real e com pendências explícitas de schema/infraestrutura e dependências.
