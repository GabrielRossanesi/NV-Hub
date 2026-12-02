# NV Hub — homologação do Prompt 01.1

Data: 09/10/2026. Base: `main`, commit `575abea` (`feat: integrate operational planner and refine responsive workspace`).

## 1. Resumo executivo

**Trabalho local concluído. Homologação operacional completa bloqueada. Não liberar publicação com base somente nesta rodada.**

O usuário confirmou nesta conversa: **“Ainda não; documentar os testes de banco como bloqueados”**, em resposta à identificação/autorização de PostgreSQL descartável ou de homologação. Não existe destino de teste autorizado nesta rodada. Nenhuma conexão PostgreSQL foi aberta; não houve migration, seed, restore, gravação de dados reais, alteração de credenciais, deploy, commit, push ou merge.

Resultados efetivos:

- TypeScript, lint completo, build Next 16.4.0, planner e validação sintática do Prisma passaram. Build/validate/start utilizaram URLs sintéticas temporárias no processo; nenhum arquivo de credenciais foi alterado.
- 59 cenários de segurança com fixtures passaram. Executam as actions/políticas reais, substituindo Prisma, autenticação, headers, hash e outros limites de I/O. **Não são integração PostgreSQL nem homologação Supabase.**
- Uma corrida na primeira troca de senha foi reproduzida: duas requisições passavam pela checagem anterior à transação. A ação agora consome a flag condicionalmente dentro de transação Serializable e verifica a sessão vigente. Novos testes cobrem concorrência, sessão revogada/expirada e rollback de auditoria.
- A migration nullable de auditoria foi revisada e preservada; sua aplicação e o comportamento em PostgreSQL continuam bloqueados.
- Consulta npm atual: 8 pacotes com severidade alta na árvore completa, 3 sem dependências de desenvolvimento; nenhum crítico. São duas cadeias transitivas, não oito vulnerabilidades independentes. Não foi encontrada correção compatível que justificasse alterar a stack nesta rodada.
- Smoke local confirmou login/landing, redirects sem sessão, proposta fictícia 404, cadastro público desabilitado e organização pública bloqueada. Navegador confirmou login desktop/mobile, link inválido e formulário comercial sem envio fictício.
- **A versão publicada ainda exibe a proposta fictícia `/proposta/p1`.** O bloqueio local não está entregue em produção. A consulta pública anônima da função Vercel retornou `gru1::gru1`, confirmando essa região para a requisição, sem certificar todas as funções/deployments.

Convenções: **Aprovado** = executado e passou no escopo descrito; **Falhou** = executado e apresentou problema; **Bloqueado** = dependência externa impede execução; **Não executado** = não realizado nesta rodada. Nas matrizes, a coluna PostgreSQL registra exclusivamente integração real; aprovação em fixtures fica em coluna separada.

## 2. Estado atual do Git e da arquitetura

`AGENTS.md` lido integralmente; relatórios `docs/auditoria-geral-2026-10-08.md` e `docs/implementacao-prompt-01-2026-10-08.md` consultados. Guia instalado `node_modules/next/dist/docs/01-app/02-guides/data-security.md` consultado antes da correção. Não houve troca de branch ou alteração do commit.

No início havia 41 arquivos rastreados modificados, além dos arquivos novos do Prompt 01. Foram preservados: políticas, wrappers `SandboxPage`, hook de escrita, boundary de erro, separação do store, actions, schema/migration, dependências e relatórios anteriores. As oito migrations anteriores não têm diff em relação ao Git. A migration nova permanece não rastreada, junto das demais entregas locais; não confundir presença no disco com versão publicada.

| Área | Estado encontrado antes das alterações | Risco | Ação desta rodada |
|---|---|---|---|
| Código | Prompt 01 local presente; real: clientes, tarefas/planner, publicações, empresas/auth | Resultado local ainda não prova operação publicada | Revisão de guards, relações, primeira senha, DTO e regressão |
| Banco | Runtime local remoto Railway; auxiliares Supabase; sem `DIRECT_URL` | Destino compartilhado/histórico pode ser usado por engano | Inspeção somente de configuração; sem conexão |
| Migrations | 8 anteriores + nona preparada | Auditoria externa exige nova nullability | Revisão SQL/schema/rollback; aplicação bloqueada |
| Autenticação | Better Auth; cadastro aberto desabilitado; organização via actions auditadas | Corrida de primeira senha identificada | Corrigida e testada com fixtures; E2E bloqueado |
| Dependências | Next/ESLint Next 16.4.0, Prisma 6.19.3 | Duas cadeias com alertas altos | Audit, árvore, versões disponíveis e advisories revisados |
| Testes | 49 fixtures anteriores, planner; sem integração/E2E real | Concorrência simulada não valida locks PostgreSQL | Suíte ampliada para 59; regressão e smoke executados |
| Infraestrutura | `vercel.json` gru1; corte Supabase descrito em 29/09 | Ambientes/backup/permissões atuais não comprovados | Região de uma função observada; demais controles bloqueados |

Versões instaladas confirmadas: Next e eslint-config-next 16.4.0; React/React DOM 19.2.4; Prisma CLI e `@prisma/client` 6.19.3; Better Auth 1.6.23. Prisma Client foi regenerado pelo build na versão 6.19.3. Não foram instalados pacotes nem alterados `package.json`/lockfile nesta rodada; seus diffs são do Prompt 01. O CLI Prisma consta em `devDependencies`, mas reaparece na árvore omit-dev por peers de Prisma Client/Better Auth.

Arquitetura preservada: App Router/Server Actions, Better Auth com adapter Prisma PostgreSQL, singleton Prisma, 13 models, políticas compartilhadas por organização/feature/papel, transações com auditoria e Zustand isolado no sandbox. Não foram criados módulos de produto.

## 3. Configuração Supabase/Prisma

### Conexões e classificação

Inspeção de arquivos locais e presença de variáveis do processo; valores, hosts completos, usuários, senhas e tokens omitidos. Não havia essas quatro variáveis exportadas no processo inicial, nem arquivos `.env.production*`/`.env.development*` identificados na inspeção.

| Fonte/variável | Uso efetivo | Configuração observada | Classificação e autorização |
|---|---|---|---|
| `.env` e `.env.local`: `DATABASE_URL` | `datasource.url`; runtime Prisma | Domínio Railway, remoto, porta 51246; sem SSL obrigatório/pooling/limite explícitos | Ambiente desconhecido, origem histórica documentada; tratar como produção; sem escrita/leitura de banco nesta rodada |
| `DIRECT_URL` | `datasource.directUrl`; Prisma Migrate | Ausente localmente | Configuração local incompleta para migrations |
| `.env.local`: `SUPABASE_DATABASE_URL` | Auxiliar de scripts históricos; schema não a utiliza | Supabase 6543, `sslmode=require`, `pgbouncer=true`, `connection_limit=1` | Corresponde ao projeto documentado como produção; não é homologação autorizada |
| `.env.local`: `SUPABASE_DIRECT_URL` | Auxiliar; schema não a utiliza automaticamente | Supabase 5432, SSL obrigatório | Mesmo projeto documentado de produção; sem autorização de teste |
| Processo de build/validate/start desta rodada | Somente validação local | URLs sintéticas em loopback/porta sem servidor; auth secret sintético | Ambiente local sem banco; não representa PostgreSQL operacional |
| Vercel Production | Variáveis remotas não inspecionadas ao vivo | Documento de 29/09 relata runtime Supabase 6543 + migrations 5432 | Produção; valores/configuração atuais não certificados |
| Preview/homologação | Nenhum destino identificado | Usuário confirmou indisponibilidade de banco autorizado | Bloqueado |

O reconhecimento de Railway foi refinado no script para incluir domínios `rlwy.net`. A classificação anterior “outro” era limitação do detector, não prova de que o endpoint fosse local. A ausência de `sslmode` não prova tráfego em claro: apenas não há exigência explícita verificada, e o TLS efetivo não foi medido.

### Configuração esperada, sem aplicar credenciais

O projeto usa **Prisma 6**, com `url` e `directUrl` no schema. Guias atuais podem mostrar Prisma 7/driver adapters; não foram copiados para esta arquitetura. Runtime serverless: Transaction Pooler 6543 em `DATABASE_URL`, `pgbouncer=true`, SSL e limite por instância dimensionado. Migrations: conexão direta ou Session Pooler 5432 em `DIRECT_URL`, com SSL; não usar Transaction Pooler para DDL. Conexão direta pode depender de IPv6; Session Pooler atende o caminho IPv4 documentado. [Conexões Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres), [guia Prisma/Supabase](https://supabase.com/docs/guides/database/prisma).

`connection_limit=1` é o valor documentado no projeto, não resultado de teste de carga. O singleton evita recriações por hot reload; não é pool global entre instâncias Vercel. Recuperação atual: Prisma gerencia seu pool; erros de leitura ficam visíveis; somente conflitos `P2034` recebem até três tentativas no helper Serializable. Não há retentativa genérica de escrita, rate limit distribuído ou circuito de recuperação homologado.

Ajustes exatos a realizar **depois** de existir destino autorizado:

1. Identificar projeto/branch PostgreSQL exclusivos de homologação; comprovar que são diferentes da produção e não têm dados reais compartilhados.
2. Exportar nesse processo `DATABASE_URL` com o pooler desse destino e `DIRECT_URL` com sua conexão de migrations. Não apontar automaticamente às auxiliares atuais, pois elas correspondem à produção documentada.
3. Configurar as mesmas separações por ambiente na Vercel: Preview deve usar homologação, Production deve usar produção. Definir `BETTER_AUTH_URL`/`NEXT_PUBLIC_APP_URL` por deployment e revisar `trustedOrigins`; existe origem de deployment antiga fixa no auth, a revisar antes da entrega.
4. Conferir schema, SSL, permissões do usuário runtime/migrator e limites antes de abrir conexão. Prisma CLI lê `.env`; `.env.local` não é carregado automaticamente como no Next. Usar variáveis do processo evita depender dessa diferença durante homologação.
5. Executar inspeção read-only e comparação de schema; só então autorizar a fase de migrations/testes de escrita.

`scripts/check-db-config.mjs` agora informa origem/uso da variável, reconhece Railway, considera precedência de `process.env` e explica seus limites. Não interpreta todos os formatos de dotenv nem arquivos por ambiente; não é certificação do runtime remoto.

### Conectividade, integridade e exposição por API

**Bloqueado:** conectividade PostgreSQL, versão do servidor, schema efetivo, histórico `_prisma_migrations`, drift, tabelas e integridade atuais. Não se executou `SELECT 1`, introspecção ou contagem sobre Railway/Supabase.

Preparado `scripts/inspect-db-readonly.sql`: transação READ ONLY, timeouts, versão/schema/TLS do backend, existência das 13 tabelas + histórico, migrations/checksums, colunas, FKs/índices, contagens de auditoria inválida e relações entre tenants, RLS/grants das roles de API. Não retorna senhas, sessões, tokens ou conteúdo de clientes. **SQL preparado e revisado, não executado em PostgreSQL.**

O Prisma usa Better Auth, não Supabase Auth. A autorização da aplicação não protege automaticamente a Data API do Supabase. Antes de publicar, verificar se tabelas estão expostas a `anon`/`authenticated`, políticas/grants e schemas expostos. O guia Supabase recomenda desativar a Data API quando somente Prisma é usado. Não foi constatado vazamento por essa via; o estado está **não verificado**, e nenhuma permissão foi alterada. [Orientação oficial](https://supabase.com/docs/guides/database/prisma).

Comandos **preparados, não executados**, após autorização/identificação e configuração privada de conexão:

```powershell
# O service privado deve apontar ao destino autorizado, com role de leitura.
# Não usar URL/senha na linha de comando nem copiar arquivos de credenciais.
psql --dbname="service=nvhub_homologacao_readonly" --no-psqlrc --set=ON_ERROR_STOP=1 --file=scripts/inspect-db-readonly.sql

# DATABASE_URL/DIRECT_URL já exportadas para o destino autorizado.
npx.cmd --no-install prisma migrate status
npx.cmd --no-install prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code
```

O diff acima apenas compara, não aplica SQL; pode usar o destino de `DATABASE_URL`, que também precisa ser autorizado. Exit code do diff: 0 sem diferença, 2 com diferença, 1 erro. Antes da nona migration, espera-se a diferença de nullability, não drift adicional. `migrate status` com migration pendente não significa corrupção. Não executar `migrate dev`, `db push`, reset ou seed para “corrigir” divergência em banco compartilhado.

## 4. Migration de auditoria externa

Arquivo: `prisma/migrations/20261008120000_external_audit_actor/migration.sql`. SQL exato, desconsiderando comentários:

```sql
ALTER TABLE "audit_log" ALTER COLUMN "userId" DROP NOT NULL;
```

Correspondência: `AuditLog` mapeia `@@map("audit_log")`; `userId String?`, `user User?`. A migration inicial cria `"userId" TEXT NOT NULL` e FK `audit_log_userId_fkey` → `user(id)` com ON DELETE/UPDATE CASCADE. Nenhuma das sete migrations posteriores modifica essa nullability. A nona remove somente a restrição NOT NULL: não apaga linhas, não muda IDs, não remove FK nem altera CASCADE. Usuário não nulo continua exigindo FK válida; ator externo nulo dispensa usuário fictício. Organização continua obrigatória.

As oito migrations anteriores estão preservadas. Sequência existente: `20260702205839_init_saas`, `20260703012310_add_client_model`, `20260703012408_add_responsible_user_to_client`, `20260703013336_add_task_models`, `20260703165426_add_admin_user_security`, `20260703205531_add_publications`, `20260703214813_add_publication_management_fields`, `20260929120000_supabase_read_indexes`.

SHA-256 local da nona migration: `fb9cf74d37c2d04038cc5fd24d40a1730b93caba6353a116bf43ffcfb6a6415c`. Comparar checksums das oito anteriores com o banco autorizado; o histórico descrito em 29/09 não substitui essa leitura atual. Não editar migration já aplicada para reconciliar checksum.

Código atual: decisões públicas gravam `userId: null` e ação `PUBLIC_APPROVAL_*_EXTERNAL` dentro da mesma transação da decisão. Histórico do cliente usa `log.user?.name`, sem assumir usuário obrigatório. Logs internos continuam gravando ID de usuário existente. As fixtures testam esses payloads e rollback; constraints PostgreSQL não foram testadas.

| Combinação | Avaliação |
|---|---|
| Código novo + banco antigo | Não publicar: inserção de auditoria externa nula falha; transação deve desfazer decisão, ainda pendente de prova real |
| Código antigo + coluna nullable, antes de logs externos | Escritas internas continuam compatíveis; validar leituras do Prisma antigo |
| Código antigo + logs externos existentes | Não presumir rollback seguro: schema antigo define usuário obrigatório e há leitura antiga com `log.user.name`; registros nulos podem quebrar consultas/leitores antigos |
| Código novo + migration aplicada | Combinação pretendida; integração/concorrência ainda bloqueadas |

**Rollback:** manter coluna nullable e preservar logs externos. Não executar SET NOT NULL nem excluir logs para permitir rollback. Preparar um artefato de rollback que já aceite ator nulo e preserve as proteções atuais. Voltar cegamente ao commit `575abea` reintroduz problemas do Prompt 01 e não é um rollback aprovado. ON DELETE CASCADE ainda pode remover auditoria de usuário/organização excluídos: política de retenção e tipo/snapshot de ator precisam ser definidos antes do histórico global.

**Prontidão:** aprovada na revisão estática como alteração pequena e não destrutiva; **aplicação bloqueada**, não certificada no Supabase. ALTER TABLE requer lock; validar espera/duração em homologação e definir janela/timeout antes da futura produção.

Sequência futura de homologação/rollout, não realizada:

1. Identificação e autorização do ambiente; backup apropriado e destino de recuperação comprovado.
2. Conferir as oito migrations, checksums, FKs, contagens e `userId NOT NULL`; rejeitar drift não explicado.
3. Em homologação, aplicar a nona com `prisma migrate deploy`; esse comando aplica todas as pendentes, portanto revisar a lista inteira antes. Nunca executá-lo apontado à produção nesta rodada.
4. Confirmar histórico sem falha, nullability, FKs/contagens preservadas e `prisma validate`/diff sem drift. Criar logs sintéticos interno/externo e testar decisão pública com o código novo.
5. Executar as matrizes abaixo, incluindo concorrência em conexões independentes e falha de auditoria controlada exclusivamente no teste.
6. Após aceite e autorização separada de produção: backup atual, conferência do estado, migration autorizada, verificação do schema, deploy do artefato compatível e smoke com contas sintéticas autorizadas.
7. Monitorar erros de aprovação/auth/Prisma, conflitos de serialização e pool. Se houver falha, suspender rollout, usar artefato compatível e manter a coluna nullable; restore completo somente em cenário de recuperação autorizado, com reconciliação das gravações posteriores.

## 5. Matriz de testes multi-tenant

Fixtures: organizações A/B, usuários `uA`/`uB`, papéis owner/admin/member/viewer, sem membership e operador. Os papéis são alternados entre testes; não há seis contas reais provisionadas. PostgreSQL futuro deve usar contas distintas por papel e sessões reais, com dados sintéticos identificáveis e sem dados de clientes de produção.

| ID | Cenário e resultado esperado | Evidência local com fixtures | PostgreSQL real |
|---|---|---|---|
| D01 | A não lista clientes/tarefas/publicações B; tarefa B por ID não retorna | Aprovado | Bloqueado |
| D02 | A não altera cliente/tarefa/publicação B | Aprovado; também arquivo, restore e renovação de publicação B | Bloqueado |
| D03 | Publicação A não aceita cliente B | Aprovado | Bloqueado |
| D04 | Responsável pertence ao tenant nos três módulos | Aprovado | Bloqueado |
| D05 | IDs manipulados não contornam escopo | Aprovado | Bloqueado |
| D06 | Organização suspensa impede leitura/escrita | Aprovado | Bloqueado |
| D07 | Viewer lê os três módulos autorizados | Aprovado | Bloqueado |
| D08 | Viewer não cria | Aprovado | Bloqueado |
| D09 | Viewer não edita/conclui/reabre/adiciona nota/renova link | Aprovado; tarefas usam ID válido de A para não mascarar falha de papel com erro de tenant | Bloqueado |
| D10 | Viewer não arquiva | Aprovado | Bloqueado |
| D11 | Viewer não restaura | Aprovado | Bloqueado |
| D12 | Member executa fluxo permitido | Aprovado | Bloqueado |
| D13 | Admin/Owner executam fluxo permitido | Aprovado, um cenário por papel | Bloqueado |
| D14 | Sem membership/sem sessão/papel desconhecido são recusados | Aprovado | Bloqueado |
| D15 | Operador só simula organização ativa e respeita suspensão | Aprovado | Bloqueado |
| D16 | Operador respeita features dos três módulos | Aprovado | Bloqueado |
| D17 | Feature desabilitada bloqueia leitura/criação/arquivo/restore | Aprovado por módulo; edição também exercitada | Bloqueado |
| D18 | Feature habilitada permite fluxo; ausência usa padrão do plano | Aprovado; padrão Starter também testado | Bloqueado |
| D19 | Restauração de cliente respeita quota | Aprovado | Bloqueado |
| D20 | Duas criações disputam a última vaga e só uma entra | Aprovado com fila de transações simulada | Bloqueado; serialização/locks reais não comprovados |
| D21 | Active organization manipulada e set-active para B não concedem acesso | Aprovado | Bloqueado |
| D22 | Novo usuário/novo owner recebem primeira senha obrigatória | Aprovado no payload de provisionamento; nested writes não são integração real | Bloqueado |
| D23 | Senha temporária bloqueia operação/admin/API genérica | Aprovado | Bloqueado |
| D24 | Troca válida libera flag e revoga outras sessões | Aprovado | Bloqueado |
| D25 | Reset administrativo exige troca e revoga todas as sessões | Aprovado | Bloqueado |
| D26 | Sessão revogada durante hash/expirada não troca a senha | Aprovado | Bloqueado |
| D27 | Primeira troca concorrente aceita uma requisição e um log | Falhou antes; Aprovado após correção | Bloqueado |
| D28 | Falha de auditoria desfaz senha/flag/revogação | Aprovado | Bloqueado |

Para homologar D20/D27, disparar requisições simultâneas em sessões/conexões independentes e verificar estado final/contagem de auditoria no PostgreSQL. A fila em memória das fixtures serializa operações e **não comprova** comportamento do isolamento Serializable do banco. Verificar também reset administrativo concorrendo com primeira troca e remoção de membership durante escrita; esses interleavings adicionais não foram executados em banco real.

## 6. Matriz de aprovação pública

| ID | Cenário e resultado esperado | Evidência local com fixtures | PostgreSQL real |
|---|---|---|---|
| E01 | Token válido decide e grava ator externo nulo | Aprovado | Bloqueado |
| E02 | Token expirado não consulta nem decide | Aprovado | Bloqueado |
| E03 | Token revogado não decide | Aprovado após renovação/edição/restore | Bloqueado |
| E04 | Arquivada não consulta nem decide | Aprovado | Bloqueado |
| E05 | Organização suspensa bloqueia link | Aprovado | Bloqueado |
| E06 | Feature desabilitada bloqueia link | Aprovado | Bloqueado |
| E07 | Aprovação repetida não duplica decisão/log | Aprovado, inclusive chamadas idênticas concorrentes simuladas | Bloqueado |
| E08 | Pedido de alteração repetido idêntico é idempotente | Aprovado | Bloqueado |
| E09 | Aprovar após pedir alteração é recusado | Aprovado | Bloqueado |
| E10 | Duas decisões opostas simultâneas geram só um estado final/log | Aprovado em I/O simulado | Bloqueado |
| E11 | Falha de auditoria desfaz decisão | Aprovado com falha sintética; não se sabotou infraestrutura real | Bloqueado |
| E12 | Renovação abre pendente e invalida link antigo | Aprovado | Bloqueado |
| E13 | Edição invalida aprovação do conteúdo anterior | Aprovado | Bloqueado |
| E14 | Link público válido dispensa login | Aprovado com sessão sintética ausente | Bloqueado para link real |
| E15 | DTO público não expõe organização, cliente, responsável ou dados internos | Aprovado na seleção explícita/revisão e assertions de organização | Bloqueado para resposta real autenticada pelo token |

Revisão de código confirma decisão/auditoria na mesma transação, atualização condicional, limite de transições, token revogável com expiração no servidor e log externo sem usuário inventado. Não houve decisão sobre publicação real. O link comprova posse do token, não identidade civil do aprovador. Rate limit atual é em memória por instância e não foi homologado sob carga distribuída.

## 7. Dependências e vulnerabilidades

Consultas frescas ao registro npm e advisories em 09/10/2026. Evidências brutas: `docs/npm-audit-full-2026-10-09.json`, `docs/npm-audit-production-2026-10-09.json`, `docs/npm-ls-2026-10-09.json`. Relatórios de 08/10 preservados.

| Consulta | Críticos | Altos | Moderados | Total |
|---|---:|---:|---:|---:|
| `npm audit --json` | 0 | 8 | 0 | 8 |
| `npm audit --omit=dev --json` | 0 | 3 | 0 | 3 |

| Pacote instalado | Advisory direto/herdado | Superfície no NV Hub | Tratamento |
|---|---|---|---|
| deepmerge-ts 7.1.5 | GHSA-ggr8-5vv4-36mx; direto, alto; afetado <8 | Merge de grafos recursivos na cadeia de configuração Prisma | Configuração confiável; sem entrada externa identificada nessa API |
| @prisma/config 6.19.3 | Herdado de deepmerge-ts | Configuração/CLI Prisma | Exigir atualização compatível upstream |
| prisma 6.19.3 | Herdado de @prisma/config | CLI/build e peers presentes em omit-dev | Não tratar como ausente de produção |
| braces 3.0.3 | GHSA-vfj7-8cjw-p6xm; direto, alto; afetado <=3.0.3 | Padrões glob profundamente aninhados | Somente padrões confiáveis de lint/CI |
| micromatch 4.0.8 | Herdado de braces | Cadeia de lint | Aguardar cadeia corrigida |
| fast-glob 3.3.1 | Herdado de micromatch | Cadeia de lint | Aguardar cadeia corrigida |
| @next/eslint-plugin-next 16.4.0 | Herdado de fast-glob | Plugin de lint | Manter alinhado à versão Next |
| eslint-config-next 16.4.0 | Herdado do plugin | Configuração de lint; ausente no audit omit-dev | Não fazer downgrade para 14.2.35 |

Advisories: [deepmerge-ts, mantenedor](https://github.com/RebeccaStevens/deepmerge-ts/security/advisories/GHSA-ggr8-5vv4-36mx), [braces, registro do advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm), [braces, discussão no repositório](https://github.com/micromatch/braces/issues/70).

Para deepmerge, a condição documentada exige grafos recursivos; JSON comum não cria ciclos. Não foi encontrado caminho de input HTTP para essas funções/configurações Prisma; isso é análise estática de alcançabilidade, não prova de impossibilidade. O registro fornece deepmerge-ts 8.0.2, mas `@prisma/config` instalado fixa 7.1.5, e 6.19.3 é a maior versão Prisma 6 encontrada. Não há troca transitiva compatível demonstrada. A sugestão automática Prisma 6.12.0 seria downgrade e foi rejeitada. [Condição e correção do mantenedor](https://github.com/RebeccaStevens/deepmerge-ts/security/advisories/GHSA-ggr8-5vv4-36mx).

Para braces, a versão publicada consultada continua 3.0.3, sem patch indicado pelo advisory. A cadeia identificada atende ESLint, não uma rota de negócio que aceite globs. Sem executar lint com padrões arbitrários fornecidos por terceiros, a exposição identificada é do tooling. Não foi aplicado override incompatível, downgrade Next/ESLint ou `audit fix --force`. [Advisory braces](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm).

| Risco residual | Mitigação e condição para corrigir | Responsável | Recomendação de publicação |
|---|---|---|---|
| Alto — cadeia Prisma/deepmerge | Configuração versionada/confiável; não aceitar objetos externos em configuração/CLI; aguardar Prisma compatível corrigido ou avaliar migração de major em trabalho próprio com regressão | Mantenedores Prisma/deepmerge; responsável técnico NV Hub a designar | Sem aceite automático; reavaliar pacote/deployment e registrar aceite humano de risco se permanecer |
| Alto — cadeia ESLint/braces | Padrões confiáveis; não executar CI sobre configuração não revisada; atualizar cadeia quando houver patch compatível | Mantenedores braces/micromatch/Next; responsável técnico NV Hub a designar | Risco de tooling separado do runtime; manter rastreado, sem declarar audit zerado |

`npm ls --all` retornou árvore com seis pacotes **extraneous** locais: `@emnapi/core 1.10.0`, `@emnapi/runtime 1.11.3`, `@emnapi/wasi-threads 1.2.1`, `@img/sharp-wasm32 0.35.5`, `@napi-rs/wasm-runtime 1.1.5`, `@tybys/wasm-util 0.10.2`. Não houve missing/invalid indicado nesse inventário; os extraneous não foram removidos. Reproduzir instalação limpa com `npm ci` em checkout/CI isolados antes da publicação; não tomar `node_modules` desta máquina como inventário exato do deployment. A árvore omit-dev inclui Prisma por peers do Client e Better Auth, apesar da declaração dev do CLI.

Não foi confirmado alerta crítico no lockfile local atual. Isso **não certifica a árvore do deployment publicado**, que não foi reconstituída nem atualizada nesta rodada.

## 8. Testes de regressão

| Verificação | Resultado | Escopo/evidência |
|---|---|---|
| `npx.cmd --no-install tsc --noEmit` | Aprovado, exit 0 | Tipagem local |
| `npm.cmd run lint` | Aprovado, exit 0 | Lint completo; sem diagnósticos |
| ESLint dos três arquivos JS/TS alterados nesta rodada | Aprovado, exit 0 | Repetido após a última mudança do inspetor de configuração |
| `npm.cmd run build` | Aprovado, exit 0 | Prisma generate 6.19.3 + Next 16.4.0; sem migration |
| `npm.cmd run test:planner` | Aprovado, exit 0 | America/Sao_Paulo; calendário/datas/atraso |
| `npm.cmd run test:security` | Aprovado, exit 0 | 59 fixtures; sem banco/rede/PrismaClient |
| `npx.cmd --no-install prisma validate` | Aprovado, exit 0 | Schema sintático com URLs sintéticas; não valida conectividade |
| `node scripts/check-db-config.mjs` | Aprovado | Configuração sanitizada; sem conexão |
| `node --check` nos scripts JS alterados | Aprovado | Sintaxe de scripts |
| `git diff --check` | Aprovado | Sem erro de whitespace; aviso Git de LF/CRLF no lockfile anterior |
| Integração PostgreSQL/migrations/FKs/locks | Bloqueado | Ausência de ambiente autorizado confirmada pelo usuário |

Build/start foram executados com autorização do ambiente de ferramentas e variáveis temporárias sintéticas; o aviso de carregamento `.env` não significa uso das URLs reais, pois as exportadas prevaleceram. Nenhum arquivo `.env` real foi editado. Não houve falha final de build/lint/tipagem. O teste novo de corrida falhou antes da correção (`2 != 1`) e passou depois; essa falha não foi ocultada.

### Smoke HTTP e navegador

Evidência HTTP local salva em `docs/http-smoke-2026-10-09.json`; servidor temporário na porta 3001 encerrado ao final, abas temporárias fechadas e override mobile removido.

| Fluxo | Resultado | Limite |
|---|---|---|
| Landing e login locais | Aprovado, HTTP 200 | Renderização pública, sem login |
| Dashboard/clientes/tarefas/publicações/empresas sem sessão | Aprovado, HTTP 307 para login com redirect | Não testa conteúdo autenticado |
| Primeiro acesso sem sessão | Aprovado, redirect para login | Troca autenticada real bloqueada |
| Sessão anônima | Aprovado, 200/null | Não exercita leitura de sessão válida no banco |
| Cadastro público com dados sintéticos válidos | Aprovado, 400 `EMAIL_PASSWORD_SIGN_UP_DISABLED` | Sem criação de usuário |
| Criação genérica de organização anônima | Aprovado, 403 | Sem gravação |
| Logout anônimo | Aprovado, 200 | Logout de sessão real bloqueado |
| Proposta fictícia local `/proposta/p1` | Aprovado, 404 | Bloqueio local confirmado |
| Aprovação inválida local `/a/invalid` | Aprovado; mensagem de link inválido/expirado/indisponível no navegador | HTTP 200 é shell da página, não aceite do token |
| Modal comercial | Aprovado; aviso “Nenhuma solicitação será enviada” e submit desabilitado | Nenhum formulário transmitido |
| Login desktop 1280×720 e mobile 390×844 | Aprovado para renderização observada; mobile sem overflow horizontal | Sem autenticação nem auditoria completa de acessibilidade |
| Botão mostrar senha | Falhou verificação de nome acessível: botão sem texto/aria-label/title | Pendência já identificada na auditoria; interface preservada nesta rodada |
| Login/logout reais e troca de organização | Bloqueado | Exigem contas/ambiente autorizado |
| Clientes/tarefas/planner/publicações, CRUD autenticado | Bloqueado | Fixtures cobrem actions; não substituem UI + PostgreSQL |
| Arquivo/restore e erros com banco real | Bloqueado | Rollback/erros apenas sintéticos |
| Carga, teclado/leitor de tela completos e mobile autenticado | Não executado | Não certificado nesta rodada |
| Ausência de mocks operacionais na versão publicada | **Falhou** | `/proposta/p1` ainda mostra proposta demonstrativa; nenhuma decisão enviada |

Produção, somente leitura pública: `/api/auth/get-session` respondeu 200/null, prefixo `X-Vercel-Id` `gru1::gru1`; `/proposta/p1` mostrou “Power & Ponto” → “Alfa Tech Consultoria”, total R$ 5.000 e controles de decisão. Não foram usados cookies autenticados na consulta HTTP nem enviados aceites/recusas no navegador. Não foi identificado o commit exato do deployment; a diferença funcional é observável. Não confundir esta inspeção limitada com homologação da produção.

No modo real local, módulos sem backend continuam indisponíveis, store de negócios vazio e comandos demonstrativos recusados; a landing mantém ilustrações explicitamente de sandbox. Há texto comercial ainda inconsistente com disponibilidade real, conforme auditoria anterior. Não se certificou ausência de mocks em todas as telas publicadas.

## 9. Backup e recuperação

Inventário local somente de metadados/hash/cabeçalho; nenhum dump foi restaurado ou usado para ler dados pessoais:

| Arquivo histórico | Bytes | Data do arquivo | Verificação |
|---|---:|---|---|
| `railway-cutover-final-20260929.dump` | 65.664 | 29/09/2026 | Cabeçalho PGDMP e SHA-256 coerente com documento de corte |
| `railway-pre-supabase-20260929.dump` | 66.124 | 29/09/2026 | Cabeçalho PGDMP/hash calculado; restore não executado |
| `railway-supabase-transfer-20260929.dump` | 66.124 | 29/09/2026 | Cabeçalho PGDMP/hash calculado; restore não executado |
| `supabase-production-20260929.dump` | 68.861 | 29/09/2026 | Cabeçalho PGDMP; SHA-256 abaixo; restore não executado |

SHA-256 do dump Supabase histórico: `38d752acf988e172ec9d84e8169d7ee0b8880ebd093d85e5ae00f38cbc62e4be`. Cabeçalho/hash não comprovam integridade lógica ou restaurabilidade. O dump de 29/09 não inclui as gravações posteriores; nenhum dos arquivos é backup atual certificado em 09/10. Pasta `backups/` e `.env*` continuam fora do Git/deploy.

| Controle operacional | Situação |
|---|---|
| Backup atual Supabase, sucesso e último horário | Bloqueado; painel/acesso operacional não inspecionado |
| Retenção e PITR contratados/habilitados | Bloqueado; plano/estado do projeto não confirmados |
| Restore em destino novo e isolado | Bloqueado; usuário confirmou ausência de ambiente autorizado |
| RPO/RTO medidos e aprovados | Não executado |
| Recuperação de env/configuração/artefato | Procedimento abaixo; ensaio não executado |
| Alertas operacionais e destino de logs | Não comprovados; código tem logs sanitizados/timings, sem integração de alertas identificada |

Procedimento futuro de ensaio, condicionado à autorização específica:

1. Responsável operacional confirma projeto de origem, política de backup/retensão/PITR, horário do snapshot e RPO/RTO pretendidos. Um plano com PITR disponível não comprova que ele esteja ativado. Conferir no painel e registrar evidência sem segredos.
2. Criar destino **novo, vazio, descartável e autorizado**, separado de produção/Preview compartilhado, com acesso restrito. Restore de dados reais exige autorização específica e proteção desses dados; preferir ensaio funcional com dados sintéticos quando bastar.
3. Obter backup atual por mecanismo aprovado; registrar tamanho, checksum, hora e inventário com `pg_restore --list`. Usar CLI PostgreSQL compatível com a versão que gerou o dump.
4. Restaurar somente no destino vazio autorizado, sem `--clean`, sem reset de banco existente, e abortar ao primeiro erro. Exemplo abaixo é **preparado, não executado**; o service privado deve identificar esse destino novo, não apenas receber um nome de homologação.

```powershell
pg_restore --list backups/restore-drill-autorizado.dump
pg_restore --dbname="service=nvhub_restore_descartavel_autorizado" --no-owner --no-privileges --exit-on-error --single-transaction backups/restore-drill-autorizado.dump
```

5. Conferir tabelas, constraints, contagens, histórico/checksums das migrations e diff. Executar login/sessões sintéticas, isolamento, logs interno/externo, aprovação e rollback de transações na cópia. Medir tempo total de recuperação e comparar com RTO; documentar gravações ausentes conforme RPO.
6. Reaplicar/revisar separadamente roles, grants/RLS, parâmetros e integrações necessários ao destino. Dumps do banco não substituem backup dos objetos de Storage nem das configurações/segredos da aplicação. [Limites e modalidades de backup Supabase](https://supabase.com/docs/guides/platform/backups).
7. Manter inventário versionado de configurações sem valores secretos: nomes e escopos de env por ambiente, domínio, região, opções de auth, feature flags, migrations, versão do artefato e serviços externos. Guardar segredos em mecanismo privado de recuperação; validar acesso do responsável sem copiá-los para o relatório.
8. Em falha de deploy, priorizar artefato compatível com schema nullable; não apontar para Railway antiga. Retorno ao banco histórico exige congelamento/reconciliação de gravações posteriores e autorização específica. Restore não é rollback automático de deployment.
9. Configurar e testar alertas de erro, indisponibilidade de banco, pool, falhas de aprovação e conflitos persistentes; evitar tokens/URLs de aprovação/PII nos logs. Não há monitoramento operacional homologado nesta rodada.

## 10. Alterações realizadas

Alterações do Prompt 01 preservadas integralmente. Incrementos específicos desta rodada:

- `app/primeiro-acesso/actions.ts`: primeira senha usa helper Serializable, verifica sessão existente/não expirada dentro da transação e `user.updateMany` condicionado à flag. Falha reverte senha, flag, sessões e log; só uma troca concorrente pode consumir a exigência. Não altera política comercial nem cria fluxo novo.
- `scripts/test-security.mjs`: quatro cenários de primeira senha e seis de isolamento/provisionamento adicionados; Viewer usa tarefa válida de A ao testar permissões; leitura Viewer cobre três módulos. Mensagem final explicita fixtures/ausência de banco. Total 49 → 59.
- `scripts/check-db-config.mjs`: origem/precedência, uso Prisma versus auxiliar, detecção Railway/Supabase, loopback e aviso de ambiente não comprovado. Não abre conexão nem imprime credenciais.
- `.env.example`: explica separação de ambientes, ausência de fallback SUPABASE_* e diferença de carregamento Next/Prisma CLI. Nenhuma credencial real modificada.
- `scripts/inspect-db-readonly.sql`: procedimento de inspeção futura, apenas leitura e metadados/contagens. Não executado.
- Este relatório e quatro evidências JSON novas: audit completo, audit omit-dev, npm ls e smoke HTTP local.

Schema/migration, UI, versões de dependências e configuração remota não foram modificados nesta rodada. Build regenerou somente artefatos locais ignorados. Não foram criadas novas funcionalidades de produto.

## 11. Pendências e bloqueios

| Prioridade | Pendência | Responsável/condição de desbloqueio |
|---|---|---|
| P0 | Banco isolado e contas reais de teste | Responsável operacional identifica e autoriza destino; usuário informou que ainda não existe |
| P0 | Integração multi-tenant, primeira senha, quotas e concorrência | Engenharia executa matrizes em PostgreSQL real autorizado |
| P0 | Migration nullable e aprovação pública real | Histórico/drift/backup conferidos; aplicação somente em homologação nesta etapa |
| P0 | Produção ainda contém proposta pública fictícia | Planejar entrega das correções após homologação; deploy exige autorização separada |
| P0 | Backup atual/restore e rollback compatível não comprovados | Responsável operacional confirma backups e autoriza ensaio em destino novo |
| P0 | Data API/RLS/grants não verificados | Administrador Supabase confere exposição de tabelas de auth/negócio antes da publicação |
| P1 | Oito pacotes com alertas altos | Engenharia acompanha correção compatível e responsável aceita risco residual de forma explícita, se necessário |
| P1 | Preview/Production/URLs auth e segredos separados | Administrador confere escopos na Vercel, sem compartilhar valores |
| P1 | Instalação limpa, árvore do artefato e CI | Executar npm ci/regressão em ambiente isolado; seis extraneous locais registrados |
| P1 | Alertas/monitoramento e rate limit entre instâncias | Definir operação mínima e ensaiar falhas; não homologado |
| P2 | Botão mostrar senha sem nome acessível e texto comercial divergente | Revisão pontual de acessibilidade/conteúdo em etapa própria |

## 12. Riscos de publicação

**Decisão: não liberar o estado local como produção homologada.**

1. Alto: código novo depende de schema nullable não comprovado no destino; decisões públicas podem falhar se publicado com schema antigo.
2. Alto: isolamento, concorrência e revogação de sessões ainda não passaram em PostgreSQL real. Fixtures não fecham esse risco.
3. Alto operacional: recuperação/backup atual/rollback compatível não ensaiados. Dump histórico não protege gravações recentes.
4. Alto, condicional: eventual exposição da Data API fora das políticas Better Auth/Prisma. Estado desconhecido; verificar antes de liberar, sem afirmar que existe vazamento.
5. Alto em dependências: duas cadeias presentes no audit; alcance HTTP não identificado pela análise estática, mitigação e condições registradas na seção 7. Não são incidentes comprovados.
6. Confiança do produto: proposta fictícia permanece publicada; correções locais não equivalem a deploy. A árvore de dependências atual da produção também não foi certificada.
7. Crescimento: mídia base64 no PostgreSQL, listagens sem paginação, quotas incompletas de outros recursos e rate limit por instância continuam limitações documentadas. Não foram adicionadas soluções novas nesta rodada.

Nenhum alerta crítico foi identificado no audit local atual; isso não elimina os bloqueios acima nem certifica produção. Nenhum risco residual foi aceito em nome do usuário.

## 13. Recomendações para o Prompt 02

Prontidão arquitetural **parcial**: a base tem componentes reutilizáveis; a homologação operacional precisa ser fechada antes de ativar módulos novos. Modelagem e planejamento podem avançar offline; não tratar a expansão como liberada para produção nem como substituto da homologação.

| Área futura | Reutilizar | Indispensável antes da ativação | Pode ser adiado com escopo explícito |
|---|---|---|---|
| Leads/CRM | Guard tenant/feature, roles, responsável, civil dates, erro/auditoria | OrganizationId em toda consulta/escrita; FK/índices; deduplicação por tenant; conversão idempotente/transacional | Ingestão Meta/Google/WhatsApp e automação avançada |
| Propostas | Clientes reais, DTO público, token/expiração e transações | Proposal/itens; dinheiro preciso; snapshot de cliente/empresa/preços/termos; versão imutável de emissão/aceite | Templates avançados, editor visual e envio automático |
| Contratos | Proposta persistida, tenant e auditoria externa | Versão do documento, vínculo ao tenant, evidência/status reais; assinatura não pode ser simulada | Conector de assinatura se não fizer parte da V1 aprovada |
| Histórico persistido | AuditLog e logs atômicos já usados | Ator externo nulo e migration homologada; retenção; eventos/targets tipados e paginação | Busca avançada/exportações analíticas |
| Cadastro empresarial | Organization e actions de operador | Definir campos realmente necessários, contatos/dados fiscais e validações; schema/DTO/formulário alinhados | Campos opcionais sem uso no fluxo da V1 |

Problemas de modelagem a decidir antes de criar tabelas:

- `organizationId` escopa dados, mas FKs de Task/Publication para Client não são compostas por tenant. Guards atuais impedem associação alheia na aplicação; decidir constraints compostas nas novas relações para defesa adicional. TaskNote também tem organização própria que precisa coincidir com Task.
- Client/Publication guardam responsável por nome; Task aponta User global, sem FK para membership. Planejar IDs estáveis e histórico/backfill revisado; renomear/remover membro não pode inventar autoria nem mover dados entre empresas.
- AuditLog tem ação/target livres e CASCADE; definir ator, entidade e retenção sem apagar logs históricos. Global history precisa de controle de acesso/paginação, não de importar store demonstrativo.
- Valores financeiros devem usar Decimal/unidades monetárias precisas, moeda e snapshots; não transportar cálculo de float do sandbox como regra de contrato.
- Status e quotas comerciais precisam de definição única; preservar preços/limites existentes até decisão do produto. Definir downgrade, arquivos/restore, contagem de membros/convites e concorrência antes de anunciar franquias completas.
- Tabelas de negócio/auth não podem ficar acessíveis por uma API externa que ignore o guard. Separar tenant da organização ativa escolhida na interface; sempre validar vínculo no servidor.
- Publicações ainda usam base64; storage deve ter vínculo por tenant, acesso privado e referências estáveis. Integrações futuras devem usar segredos no servidor, webhooks assinados/deduplicados e jobs/outbox, sem rede externa dentro de transação PostgreSQL.

Próximas etapas recomendadas para preservar o prazo de outubro: provisionar homologação e comprovar backup/restore primeiro; executar migration/matrizes e fechar riscos; só então ativar as entregas persistidas do Prompt 02. Não adicionar features novas antes de definir o escopo V1 e concluir esses gates.

### Critérios finais

| Critério | Resultado | Evidência | Próxima ação |
|---|---|---|---|
| Segurança | Aprovado local; operacional Bloqueado | 59 fixtures, corrida corrigida, API pública bloqueada no build | PostgreSQL/E2E autenticado e revisão de exposição Supabase |
| Multi-tenant | Bloqueado em banco real | D01–D28; fixtures separadas da integração | Prover destino/contas e executar matriz |
| Aprovação pública | Bloqueado operacionalmente | E01–E15; transação/DTO revisados; migration pendente | Migration + concorrência e auditoria reais |
| Banco de dados | Bloqueado; configuração local inconsistente | Railway runtime, DIRECT_URL ausente, auxiliares de produção | Configurar destino autorizado e inspecionar schema/SSL/drift |
| Migration | Aprovado na revisão; aplicação Bloqueada | SQL não destrutivo, FKs preservadas, rollback condicionado | Ensaiar oito → nove e confirmar compatibilidade |
| Dependências | Falhou critério de zero altos; risco analisado | 8 altos completo/3 omit-dev, 0 críticos local | Correção compatível ou aceite humano fundamentado |
| Backup/restore | Bloqueado | Dumps históricos localizados; nenhum restore realizado | Backup atual + restore em destino novo autorizado |
| Prontidão Prompt 02 | Parcial; ativação Bloqueada | Políticas reutilizáveis, lacunas e modelos registrados | Planejamento offline permitido; fechar gates antes de ativar |

### Respostas objetivas

1. **Efetivamente homologado:** verificações locais de código/build/tipos/lint/planner/schema sintático, 59 fixtures e smoke público do build; região de uma função publicada observada. Não houve homologação funcional PostgreSQL.
2. **Pendente:** banco isolado, migration aplicada/testada, matrizes reais, UI autenticada, configuração remota completa, backup/restore, Data API/grants, risco de dependências e entrega das correções em produção.
3. **Riscos críticos/altos:** nenhum crítico no audit local; há alertas altos e bloqueios operacionais altos descritos. Estado publicado não certificado.
4. **Migration segura/pronta:** revisada como pequena/não destrutiva; pronta para ensaio autorizado, não autorizada nem homologada para produção. Rollback deve aceitar ator nulo.
5. **Supabase configurado corretamente:** formato das auxiliares é compatível, mas o runtime local continua Railway e DIRECT_URL está ausente. Configuração remota Supabase/Vercel não certificada; não afirmar prontidão.
6. **Multi-tenant passou em banco real:** não. Bloqueado conforme confirmação do usuário.
7. **Avançar Prompt 02:** planejamento/modelagem offline podem avançar; expansão ativada depende de fechar a homologação e os riscos. Não há liberação de produção.
8. **Aprovações humanas necessárias:** identificar/autorizar banco descartável e dados sintéticos; autorizar restore em destino novo; aprovar eventuais alterações de credenciais/infra/permissions; decidir aceite de risco residual e escopo comercial; autorizar separadamente futura migration/deploy de produção. Nenhuma dessas aprovações foi presumida.
