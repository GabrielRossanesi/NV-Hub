# NV Hub — implementação do Prompt 01.2

Data: 09/10/2026. Escopo: preparação local para homologação PostgreSQL isolada. Complementa os [Prompts 01](implementacao-prompt-01-2026-10-08.md) e [01.1](homologacao-prompt-01-1-2026-10-09.md). O [guia operacional](setup-supabase-homologacao-2026-10-09.md) contém o procedimento manual completo.

## 1. Resumo executivo

**Gate 1 concluído. Gates 2 e 3 bloqueados.** Foram preparados guard de destino/autorização, templates privados, comando de migrations, provisionamento sintético, suíte PostgreSQL com módulos reais e suíte HTTP autenticada. Corrigido o nome acessível do controle de senha sem mudar layout. Regressão local aprovada e proposta fictícia local confirmada como 404.

Não existe projeto de homologação identificado e autorizado. Nenhuma conexão a banco real, migration, seed, criação de projeto, alteração de grants/RLS/Data API remota, restore, deploy, commit, push ou merge foi executada. Os comandos reais bloquearam antes de importar PrismaClient/conectar, por falta de configuração privada autorizada. Não há evidência de concorrência ou isolamento em PostgreSQL real nesta rodada.

A auditoria npm ainda aponta **8 pacotes com alertas altos**, **3 com `--omit=dev`**, **0 críticos**. Não houve atualização de dependências nesta etapa. Esses alertas precisam de avaliação antes de produção.

## 2. Estado do Git

Branch `main`, HEAD `575abea` (`feat: integrate operational planner and refine responsive workspace`). O checkout iniciou com alterações pendentes dos trabalhos anteriores, incluindo segurança, isolamento do demo, planner, schema, migration de auditoria e dependências. Foram preservadas. Nenhum reset, checkout de arquivos, rebase, commit ou publicação.

Ao concluir a implementação, `git diff --stat` mostra 45 arquivos rastreados alterados **no conjunto do checkout**, além de arquivos não rastreados. Esse diff contém também o trabalho anterior; não atribuir suas milhares de linhas removidas/adicionadas ao Prompt 01.2. O inventário específico desta rodada está na seção 13. `package-lock.json`, `prisma/schema.prisma` e as alterações operacionais prévias não foram reescritos nesta rodada.

As oito migrations históricas não aparecem no diff contra HEAD. A nona já estava preparada e continua não aplicada. O projeto permanece editável no mesmo diretório, sem criação de branch/worktree.

## 3. Arquitetura de homologação proposta

| Fluxo | Destino | Situação |
|---|---|---|
| Vercel Production | Supabase produtivo documentado, ref `jtbithltxaqfnhjadsjt` | Valores atuais do painel não verificados nesta rodada |
| Checkout local atual | Railway histórica em `DATABASE_URL` | Não autorizado para testes |
| Local/Preview de homologação | Novo projeto Supabase, roles próprias, dados sintéticos | A criar e identificar manualmente |
| Ensaio de recuperação | Outro projeto novo, vazio, restrito e descartável | A autorizar separadamente |

Não reutilizar outro schema do banco produtivo como homologação. O roteiro exige independência do projeto, credenciais, autorização limitada e confirmação do destino em tempo de execução. Preview não deve herdar segredos ou banco de Production.

## 4. Configuração Supabase/Prisma

Versões instaladas confirmadas: **Node.js 24.14.0**, **Next.js/eslint-config-next 16.4.0**, **React/React DOM 19.2.4**, **Prisma CLI/Client 6.19.3**, **Better Auth 1.6.23**. Lidas as regras AGENTS e a documentação local relevante do Next antes da alteração de código.

O datasource PostgreSQL possui `url=env("DATABASE_URL")` e `directUrl=env("DIRECT_URL")`, com generator `prisma-client-js`. São 13 models. O Prisma Client é singleton no desenvolvimento; pooling é configurado pela URL. Não há migração de versão principal, `prisma.config.ts`, adapter novo ou troca de ORM.

| Conexão | Uso esperado | Ambiente identificado | Resultado local |
|---|---|---|---|
| `DATABASE_URL` | Runtime Prisma | Railway histórica, isolamento não comprovado | Definida em `.env`/`.env.local`, efetiva de `.env.local`; porta 51246, sem SSL/pooling explícitos |
| `DIRECT_URL` | Prisma Migrate | Nenhum | Ausente nos arquivos locais inspecionados |
| `SUPABASE_DATABASE_URL` | Auxiliar histórica | Supabase de produção documentado | Porta 6543, SSL, pgbouncer e limite 1; não consumida pelo datasource |
| `SUPABASE_DIRECT_URL` | Auxiliar histórica | Mesmo Supabase produtivo | Porta 5432, SSL; não consumida pelo datasource |
| Vercel Production | Runtime publicado | Produção | Painel/valores efetivos não acessados; documentação não comprova configuração atual |
| Vercel Preview | Pré-produção | Não identificado | Banco, segredo, origens e branch scope a confirmar |

Nenhuma dessas conexões foi alterada. `scripts/check-db-config.mjs` foi executado sem conectar e continua informando apenas metadados sanitizados. Sua leitura cobre processo > `.env.local` > `.env`; não é carregador completo dos modos Next. O guia diferencia a precedência Next, Prisma CLI, Vercel e o guard dedicado.

Na homologação: runtime com transaction pooler 6543 e `pgbouncer=true&connection_limit=1&sslmode=require&schema=public`; migrator com direct/session pooler 5432 e SSL. Hosts exatos vêm do painel, com roles separadas. A documentação oficial atual contém configuração de versões mais novas; preservar o contrato instalado do Prisma 6. [Supabase: Prisma](https://supabase.com/docs/guides/database/prisma).

## 5. Proteções contra banco incorreto

O entrypoint de homologação exige `.homologacao/authorization.local.json` e `.env.homologacao.local`. Ambos permanecem ausentes, ignorados pelo Git e excluídos da Vercel. Templates públicos têm placeholders deliberadamente inválidos, sem aprovação habilitada.

Antes de conectar, o guard valida ambiente, ref, UUID do marcador, confirmação de separação e Data API, responsável, endpoints/roles exatos, SSL, opções permitidas, duas URLs distintas e digest das nove migrations. Aprovação tem UUID, `runId`, escopo e validade máxima de quatro horas. Nega Railway, projeto produtivo conhecido e projetos/endpoints/segredos descobertos nos arquivos locais dos modos conhecidos. Segredo Auth já presente no processo também é tratado como não exclusivo; auxiliares ambientes são inventariadas para negação. Conexões ambientes conflitantes bloqueiam.

Antes de escrever, ambas as conexões passam por transações **READ ONLY**: banco/schema/current_user, atributos reais das roles, ausência de membership em outras roles, CREATE somente para migrator em `public`, marcador correto e somente leitura, histórico concluído/checksums, nulabilidade e grants. Runtime exige DML nas 13 tabelas, sem ownership/TRUNCATE/TRIGGER e sem leitura/escrita no histórico de migrations. Estado vazio recusa relações públicas existentes, inclusive views e sequences. Histórico desconhecido, parcial ou divergente bloqueia.

Cada escrita consome um recibo atômico exclusivo antes de iniciar. Erros dos drivers/filhos não são encaminhados; códigos fixos impedem exposição de URLs/tokens. `check` é apenas validação local; `inspect` conecta somente após autorização e não escreve. `migrate`, `provision`, integração, fault injection e HTTP têm escopos separados.

Limites: marcador e manifesto não substituem a conferência humana; arquivos locais não são assinados e não protegem contra alguém que pode editar código/usar credenciais diretamente. O guard não realiza comparação completa de drift. Scripts históricos permanecem fora deste fluxo; não usar `seed.ts`, `db push`, `migrate reset`, comparação ou latência como atalho de homologação.

## 6. Migrations revisadas

| Ordem | Diretório | Alteração |
|---|---|---|
| 1 | `20260702205839_init_saas` | Auth, organizações, membros, features, auditoria e FKs |
| 2 | `20260703012310_add_client_model` | Cliente e índices por organização/status |
| 3 | `20260703012408_add_responsible_user_to_client` | Responsável no cliente |
| 4 | `20260703013336_add_task_models` | Tarefas/notas, FKs e índices operacionais |
| 5 | `20260703165426_add_admin_user_security` | Arquivamento de organização e primeira senha |
| 6 | `20260703205531_add_publications` | Publicações, token único e relações |
| 7 | `20260703214813_add_publication_management_fields` | Arquivamento e canais |
| 8 | `20260929120000_supabase_read_indexes` | Índices de leitura/auth/auditoria |
| 9 | `20261008120000_external_audit_actor` | Somente `audit_log.userId DROP NOT NULL` |

Ordem cronológica conferida. As oito anteriores estão inalteradas contra HEAD. Não há DELETE/TRUNCATE/DROP TABLE oculto na sequência; “DROP NOT NULL” da nona apenas permite ator externo nulo. Código mapeia ator externo e grava log com `userId=null`; o schema final mantém FK opcional.

`homolog:inventory` calcula SHA-256 por arquivo e digest agregado, exigido na aprovação: `932b0aa7fa56a78166943f5be347833bc0c86f2ef774f2b266438b2caf9496f4` nesta cópia. Executar novamente após qualquer mudança/newline da cópia, sem copiar digest desatualizado. A checagem do histórico reconhece LF/CRLF.

`prisma validate` passou. Também foi gerado offline SQL a partir do schema com `prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script`, salvo em `.homologacao/schema-expected.sql`, sem conexão. Revisão estática de tabelas, colunas adicionadas, nulabilidade, FKs e índices é consistente com a sequência. **Aplicação SQL, catálogo resultante e ausência de drift remoto ainda não comprovados.**

Vazio: executar as nove somente após aprovação `migrate`. Existente: inspecionar histórico/checksums/constraints/owners/índices/policies/triggers, comparar schema, marcar revisão explícita e autorizar somente pendências. Ausência de histórico ou divergência não é licença para `db push`/baseline/reset automático. Pós-migration, conceder DML explicitamente às 13 tabelas; não ao histórico. Rollback de aplicação deve tolerar logs externos nulos.

## 7. Scripts e dados sintéticos preparados

| Comando | Efeito preparado | Situação nesta rodada |
|---|---|---|
| `homolog:inventory` | Inventário local dos SQLs | Executado |
| `homolog:check -- OPERACAO` | Valida configuração; não conecta | Bloqueio por ausência privada confirmado |
| `homolog:inspect` | Preflight de leitura em duas conexões | Preparado; banco não acessado |
| `homolog:migrate` | `prisma migrate deploy`, pós-checagem | Preparado; não aplicado |
| `homolog:provision` | Upserts de massa sintética própria | Preparado; não executado |
| `test:homolog-guards` | 52 verificações puras de configuração/metadados simulados | Aprovado, sem DB |
| `test:integration -- --validate` | Transpila/resolver/check de 21 módulos, sem executar imports | Aprovado, sem DB |
| `test:integration` | 20 grupos em PostgreSQL real | Bloqueado antes da conexão |
| `test:http` | 10 grupos HTTP autenticados com servidor filho próprio | Bloqueado antes da conexão |

Massa: A/B independentes; organizações suspensa/flags desabilitadas/quota Starter; owner/admin/member/viewer, outsider, operador e usuário temporário; clientes, tarefas/notas e publicações com tokens controlados. Namespace estável por `runId`, e-mails `example.invalid`, referências de imagem locais. Base idempotente via upsert, sem limpeza global. Reprovisionar renova tokens e credenciais somente do namespace. Testes adicionais não são apagados: nova rodada requer novo namespace/autorização.

A suíte PostgreSQL transpila módulos reais sem alterar o código de aplicação. Apenas `next/headers` é adaptado a AsyncLocalStorage para chamada direta fora de RSC. Prisma, Better Auth/handler, hash, cookies, policies, rate limit e transações continuam reais. Dois pools independentes e PIDs sobrepostos distintos verificam que o teste concorrente não está serializado por um único pool local. Não usa o carregador de fixtures.

O rollback de aprovação pública é preparado com trigger PostgreSQL real restrito ao alvo sintético, requer escopo `fault-injection`, remove objetos próprios em `finally` e exige revisão manual se houver interrupção abrupta. Inspeção de triggers foi acrescentada ao SQL somente leitura.

HTTP provisiona a própria massa mediante escopo `http`, recompila com as variáveis aprovadas, recusa porta ocupada e inicia apenas servidor filho de loopback. Testa cookie/sessão, páginas e conteúdo A/B, viewer, seleção, signup/plugin, primeira senha e sign-out. Não aceita um servidor remoto/existente que possa estar conectado a produção.

## 8. Testes executados e bloqueados

| Verificação | Resultado | O que comprova |
|---|---|---|
| `npx.cmd tsc --noEmit` | PASS | Tipagem local |
| `npm.cmd run lint` | PASS | Lint local, incluindo novos scripts; artefatos compilados ignorados |
| `npm.cmd run build` | PASS | Next 16.4 + Client Prisma 6.19.3, com valores sintéticos de loopback sobrescrevendo banco/Auth/origem |
| `npm.cmd run test:planner` | PASS | Regras locais do planner em America/Sao_Paulo |
| `npm.cmd run test:security` | PASS, 59 cenários | Fixtures; **não** PostgreSQL |
| `npm.cmd run test:homolog-guards` | PASS, 52 verificações | Barreiras puras com metadados simulados; **não** permissões remotas |
| `prisma validate` | PASS | Sintaxe/estrutura do schema; **não** conectividade |
| Diff do schema a partir de vazio | PASS offline | Geração SQL; **não** aplicação das migrations |
| `test:integration -- --validate` | PASS, 21 módulos | Import resolution/transpilação e sintaxe; **não** testes funcionais reais |
| `node --check` dos runners | PASS | Sintaxe JavaScript |
| PostgreSQL/HTTP sem configuração privada | BLOQUEADO esperado, exit 2 | `private-configuration-missing-or-invalid`, antes de conectar |
| Nome acessível do botão de senha | PASS no navegador local | “Mostrar senha”/pressed=false → “Ocultar senha”/pressed=true |
| `/proposta/p1` local | PASS, HTTP 404 | Demo bloqueado no build local |
| `npm audit` completo/omit dev | Executados, alertas residuais | Não considerar exit 1 do audit como aprovação de segurança |
| Testes E2E autenticados/Preview | BLOQUEADOS | Dependem de ambiente e contas sintéticas reais |
| Backup atual/restore/RPO/RTO | BLOQUEADOS | Dependem de painel, origem/destino e autorização própria |

O servidor do smoke utilizou exclusivamente `127.0.0.1:1` como banco sintético inacessível e foi encerrado; nenhuma consulta a banco remoto. O smoke público não incluiu login autenticado. A primeira tentativa de fetch pelo terminal isolado foi bloqueada pela restrição local de rede; a repetição em processo autorizado confirmou HTTP 404. Não houve falha funcional da rota.

Evidências: [smoke sanitizado](http-smoke-prompt-01-2-2026-10-09.json), [imagem do login](evidencias/login-acessibilidade-prompt-01-2.png), [audit completo](npm-audit-full-prompt-01-2-2026-10-09.json), [audit omit dev](npm-audit-production-prompt-01-2-2026-10-09.json).

Categorias mantidas separadas: fixture/unitário; integração PostgreSQL; HTTP autenticado; E2E visual. Os roteiros futuros abrangem tenant A/B, IDs manipulados, roles, flags/suspensão/operador, sessões/troca/reset, CRUD/planner/arquivo/restauração, limite concorrente, tokens válido/expirado/revogado, reenvio, decisões simultâneas, auditoria externa nula e rollback. Nenhum destes cenários foi declarado aprovado com PostgreSQL nesta rodada.

## 9. Segurança da Data API

Não foi encontrado consumidor Data API/Supabase Auth no fluxo do aplicativo: Better Auth persiste via Prisma. A recomendação para o **novo projeto** é desativar a Data API; o guard exige confirmação manual. A recomendação é respaldada pelo [guia oficial de Prisma](https://supabase.com/docs/guides/database/prisma).

Painel de produção não verificado. Revisão pendente: schemas expostos, grants `PUBLIC`/`anon`/`authenticated`, default privileges, RLS/policies e acesso a tabelas Better Auth e de negócio por outros caminhos. Cookie Better Auth não equivale a JWT Supabase Auth; não presumir isolamento com `auth.uid()`. Não habilitar API ou alterar RLS/grants produtivos sem impacto/testes/autorização. O guia contém checklist; o SQL de inspeção existente permanece somente leitura.

## 10. Configuração Vercel

`vercel.json` solicita região `gru1`. Build atual: `prisma generate && next build`; não aplica migrations. Não foram modificadas variáveis remotas nem criado Preview. O guia relaciona `DATABASE_URL`, `DIRECT_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_DATA_MODE`, `PERF_LOGGING` e flags de plataforma realmente consumidas. [Vercel: variáveis por ambiente](https://vercel.com/docs/environment-variables).

Production deve usar produção e Preview dedicado deve usar homologação, com segredos exclusivos. Variáveis `SUPABASE_*` históricas não substituem o datasource; seeds não pertencem ao deploy. Better Auth já considera as duas origens de ambiente, mas também contém hosts fixos produtivo/histórico. Configurar origem exata de Preview/domínio estável e validar cookies/Origin/CSRF/redirects; não usar wildcard global. O auth-client usa origem relativa. Um novo deployment futuro precisa incorporar as variáveis; nenhum foi feito nesta rodada.

## 11. Backup e recuperação

Os dumps locais de setembro e a documentação de migração foram preservados. Não são backup atual nem prova de restore. Não houve download/restauração de dados reais nesta etapa.

Procedimento preparado no guia: conferir último sucesso/retenção/PITR no projeto correto, exportar backup atual com autorização e armazenamento seguro, registrar checksum, criar **outro destino vazio**, autorizar restore exato, impedir integrações reais, verificar integridade lógica/tenants/schema/histórico e medir RPO/RTO. Storage/configurações/roles/secrets precisam de inventário separado; o backup do banco não cobre objetos Storage. [Supabase: backups](https://supabase.com/docs/guides/platform/backups).

Nenhum comando de restore automatizado. Rollback de aplicação precisa suportar a nulabilidade nova; adicionar NOT NULL após aprovações externas exige análise de dados e não foi proposto como atalho.

## 12. Vulnerabilidades restantes

Auditoria atual preservada em arquivos próprios do Prompt 01.2, sem sobrescrever as evidências anteriores. São duas causas transitivas propagadas por oito pacotes, não oito falhas independentes identificadas no código de negócio.

| Cadeia instalada | Alerta/efeito | Encaminhamento |
|---|---|---|
| `prisma@6.19.3 → @prisma/config@6.19.3 → deepmerge-ts@7.1.5` | Alto: exaustão de pilha em merge recursivo; [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) | Atualização coordenada de Prisma/Client/config e compatibilidade Better Auth, com regressão; não aplicar major/override às cegas |
| `eslint-config-next@16.4.0 → @next/eslint-plugin-next → fast-glob@3.3.1 → micromatch@4.0.8 → braces@3.0.3` | Alto: exaustão de pilha por padrões profundamente aninhados; [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) | Revisar correção compatível do tooling, alinhando Next/eslint-config; não downgrade automático |

`npm explain prisma` confirma peers opcionais de `@prisma/client` e Better Auth/prisma-adapter. Assim, o CLI/config ainda aparece no audit com `--omit=dev` apesar da declaração dev no projeto. Isso não prova uma rota HTTP explorável, mas também não autoriza declarar a árvore produtiva livre de alertas. Avaliar alcance no artefato publicado e entradas de configuração/padrões controláveis antes de aceitar risco.

O audit sugere downgrade de Prisma para 6.12.0 e eslint-config-next para 14.2.35, classificados como mudanças incompatíveis. Não foram aplicados `npm audit fix --force`, downgrade de Next/Prisma ou upgrades para versões principais/release candidates. Gate 3 exige decisão documentada sobre remediação ou risco residual com evidência.

## 13. Inventário específico de arquivos

Alterados nesta rodada:

- `app/login/page.tsx`: `aria-label` dinâmico e `aria-pressed` no botão de senha, sem alteração visual.
- `package.json`: comandos de guard/inventário/inspeção/migrate/provision/integração/HTTP.
- `.gitignore`: diretório privado `.homologacao/`.
- `.vercelignore`: diretório privado e templates de homologação fora do upload.
- `eslint.config.mjs`: ignorar módulos gerados na área privada.
- `scripts/inspect-db-readonly.sql`: inventário somente leitura de triggers para revisar resíduos de teste.

Criados:

- `config/homologacao.example.json`, `config/homologacao.env.example`.
- `scripts/homologacao.mjs` e `scripts/homologacao/{guard,process,synthetic,modules,session}.mjs`.
- `scripts/test-homolog-guards.mjs`, `scripts/test-integration.mjs`, `scripts/test-http-homologacao.mjs`.
- Este relatório e `docs/setup-supabase-homologacao-2026-10-09.md`.
- Dois JSONs `docs/npm-audit-*-prompt-01-2-2026-10-09.json`, `docs/http-smoke-prompt-01-2-2026-10-09.json` e PNG de acessibilidade em `docs/evidencias/`.

Gerados localmente, ignorados: `.homologacao/compiled/`, `.homologacao/schema-expected.sql`, `.next/`, Prisma Client e cache TypeScript. Não há manifesto privado preenchido, recibo autorizado, credenciais de homologação ou massa real criada.

## 14. Instruções manuais para o responsável

1. Aprovar criação de **projeto separado**, responsável, região/plano e bootstrap restrito. Criar no painel e registrar seu ref; não enviar senhas/URLs ao chat.
2. Confirmar independência da produção/Railway. Criar roles runtime/migrator limitadas e marcador próprio de leitura, conforme o guia; revisar Data API.
3. Obter conexões e segredo Auth próprios, preencher arquivos privados/ACLs e aprovação inicialmente `inspect`, com prazo de até quatro horas e digest revisado.
4. Executar `homolog:check -- inspect` e, quando autorizado, `homolog:inspect`. Conferir a evidência antes de liberar escrita.
5. Autorizar `migrate`; aplicar sequência conforme banco vazio/existente; revisar os grants DML e atualizar estado do manifesto.
6. Emitir aprovação para namespace sintético, integração/fault injection e HTTP. Rodar as suites e E2E separadamente, registrar resultados sanitizados e tratar qualquer falha antes de Gate 2.
7. Conferir Vercel Production/Preview, exposição Data API, dependências, backup atual, restore em outro destino e rollback. Autorizar rollout somente após Gate 3; não há publicação nesta rodada.

Exemplo de próxima autorização: “Autorizo preparar o novo projeto Supabase de homologação REF confirmado no painel, separado da produção, sob responsabilidade de NOME, incluindo roles limitadas e marcador. Não autorizo migrations, seed, restore ou deploy nessa etapa.” O ref deve ser real e verificado, não o placeholder do template. Aprovações posteriores descrevem operação/run/prazo próprios.

## 15. Resultado dos gates

| Gate | Resultado | Evidência | Pendências |
|---|---|---|---|
| Preparação local | **APROVADO** | Configuração/migrations revisadas; scripts e suites preparados; 52 guards, 59 fixtures, planner, tipagem/lint/build/Prisma aprovados; smoke 404/acessibilidade; guia e relatório | Execução real permanece separada; alertas npm registrados |
| Homologação PostgreSQL | **BLOQUEADO** | Runners recusam ausência de configuração privada; nenhuma evidência funcional real alegada | Criar/identificar/autorizar banco; bootstrap, migrations/grants, massa, suites PostgreSQL/HTTP/E2E e concorrência reais |
| Prontidão produção | **BLOQUEADO** | Nenhum deploy/config remoto/restore realizado | Gate 2; backup/restore atuais, Data API, variáveis Vercel, vulnerabilidades, rollback e rollout aprovados |

## 16. Recomendação para o Prompt 02

**Pode iniciar o planejamento**, definindo entidades, fluxo de Leads/CRM/Propostas/Contratos, permissões, isolamento por organização, auditoria e critérios de aceite. Manter o Gate 2 como frente P0 e não interpretar novos módulos como liberação de produção.

Nesta rodada não foram expandidos produto, financeiro ou integrações. Para fechar o projeto ainda em outubro, o primeiro caminho crítico é disponibilizar o banco separado e executar a homologação; a prontidão final depende também do escopo do Prompt 02 e dos resultados reais. Não prometer “100%” a partir de build/fixtures. Consolidar o cronograma após resolver infraestrutura e confirmar o escopo funcional restante.
