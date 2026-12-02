# NV Hub — Gate 2C: preparação e autorização pendente

Preparação concluída em 12/10/2026. **Gate 2C funcional ainda não executado nem aprovado.** Nenhum grant, seed, teste PostgreSQL/HTTP com escrita ou migration foi executado nesta rodada. Não repetir bootstrap, recuperação de ACL ou migrations.

## Diagnóstico comprovado

O recibo do Gate 2B `gate2b-9a46da11-feb1-4c33-a44f-21557c405a47/receipt.json`, seu `after.json` e o backup anterior foram conferidos offline. O catálogo registrado passa novamente pelo validador completo: nove migrations, 13 tabelas de aplicação, 142 colunas, 13 PKs, 25 índices explícitos e 17 FKs. O SHA-256 do backup confere com o recibo. Isso é evidência histórica, separada da consulta atual.

O usuário executou o Plan administrativo somente leitura às **2026-10-13T00:27:20.716Z / 12/10 21:27:20 -03:00**, confirmando:

| Verificação atual | Resultado |
|---|---|
| Instância física e SQL | `7616508317758416964`, ambas verificadas |
| Destino | `127.0.0.1:5432/nvhub_homologacao` |
| Marcador | `85d36568-0231-442b-a999-2553f0d2b8cb` |
| Migrator | Privilégios mínimos confirmados |
| Histórico | Nove concluídas; nenhuma pendência |
| Digest | `932b0aa7fa56a78166943f5be347833bc0c86f2ef774f2b266438b2caf9496f4` |
| Schema | Corresponde ao schema Prisma revisado e fixado por hash |
| HBA | Hash e descritor completo preservados |
| Runtime | Sem privilégios excessivos, mas **DML ausente nas 13 tabelas** |
| Autenticação runtime | Pendente; a inspeção de privilégios foi feita pelo migrator |

**Bloqueio real:** `account`, `audit_log`, `client`, `invitation`, `member`, `organization`, `organization_feature`, `publication`, `session`, `task`, `task_note`, `user`, `verification` não possuem o conjunto de DML necessário ao runtime. As migrations não concederam esses privilégios. Os runners abortam antes das fixtures enquanto isso persistir. A concessão depende de autorização própria; nenhuma foi feita.

Não existem `.env.homologacao.local` nem `.homologacao/authorization.local.json` no momento da inspeção. O novo launcher dispensa esses arquivos: senhas entram em prompts ocultos e seguem por stdin UTF-8/processos locais. Segredo de autenticação e senha sintética são aleatórios por execução e ficam somente em memória. Nenhuma senha deve ser enviada ao chat.

## Fixtures preparadas

Cada execução recebe UUID novo e namespace `hml_<UUID sem hífens>_`. Integração e HTTP usam runs diferentes, executados sequencialmente.

| Organização | Usuários e finalidade | Dados iniciais |
|---|---|---|
| A | owner, admin, member, viewer, usuário em primeiro acesso | Cliente, tarefa com responsável, nota, publicação pendente, auditoria |
| B | owner e member próprios; publicação desabilitada para testar feature flag | Cliente, tarefa, nota, publicação pendente, auditoria |
| C | owner, admin, member e viewer próprios | Cliente, tarefa, nota, publicação pendente, auditoria |
| quota | Owner A; plano starter | Dois clientes ativos e um arquivado; concorrência pela última vaga |
| suspended | Owner A | Organização suspensa |
| disabled | Owner A | Módulos desabilitados |

Também existem outsider sem membership e operador de plataforma, ambos sintéticos. Total inicial: **6 organizações, 13 usuários, 13 contas, 14 memberships, 6 clientes, 3 tarefas, 3 notas, 3 publicações, 3 auditorias e 6 conjuntos de flags**. Sessões e demais auditorias surgem nos testes reais, após autorização.

E-mails são `@example.invalid`, em minúsculas para corresponder à normalização do adapter Better Auth instalado. Senhas são hashadas pelo Better Auth; nenhum cliente real, documento real ou token de produção é usado. Tokens de aprovação têm aleatoriedade criptográfica e não são publicados nos resultados.

O provisionamento é transacional, usa lock de namespace e apenas `create`. Colisões com usuários, e-mails, organizações, slugs ou PKs abortam e revertem a fixture; nunca fazem reset por upsert. Não executar o seed geral do projeto nem `homologacao.mjs provision` antes das suítes: cada suíte cria sua própria massa e exige namespace novo.

## Testes preparados: PostgreSQL (23 grupos)

`node scripts/test-integration.mjs --list` lista todos os grupos sem conectar ao banco:

1. Login real e sessão persistida.
2. Seleção de organização validando membership.
3. Leituras de clientes, tarefas, notas e planner A/B/C; acesso negado às outras duas organizações.
4. IDs, relações e responsáveis de B recusados em A.
5. Mutações cruzadas A/C recusadas nos dois sentidos.
6. FK inválida provoca rollback integral, sem tarefa ou nota residual.
7. Viewer lê e não executa mutações operacionais.
8. Usuário sem membership é bloqueado.
9. Features desabilitadas e suspensão bloqueiam acesso.
10. Operador respeita flags, suspensão e auditoria.
11. CRUD de clientes, arquivo, restauração e auditoria.
12. CRUD de tarefas, notas e datas civis.
13. CRUD de publicações, arquivo, restauração e revogação.
14. Última vaga do plano: concorrência com pools independentes.
15. Primeiro acesso bloqueia operação e autenticação administrativa.
16. Definição inicial de senha concorrente tem um vencedor e revoga outras sessões.
17. Reset administrativo revoga sessões e exige nova troca.
18. Sessão expirada ou revogada é rejeitada.
19. Revogação por conexão independente durante a troca de senha é rejeitada.
20. Aprovação pública válida/repetida: exatamente uma auditoria externa com `userId=null`, sem exposição de campos privados.
21. Tokens expirados ou revogados são rejeitados.
22. Decisões públicas simultâneas têm um vencedor e uma auditoria.
23. Falha real de auditoria reverte a decisão pública.

O último grupo exige **autorização separada de fault injection**: migrator cria uma função e um trigger temporários `hml_fail_<run>` em `audit_log`, limitados à publicação sintética, organização A do run e ator externo nulo. Remove ambos no `finally`. Isso é DDL temporário de teste, **não uma migration**; o histórico Prisma permanece com nove entradas. Se esse escopo não for autorizado, não iniciar esta suíte completa.

O harness importa actions, Better Auth, políticas, transações e Prisma reais, com duas instâncias/pools independentes. Só adapta o contexto de headers do Next para execução fora do servidor. Não equivale a E2E visual.

## Testes preparados: HTTP (11 grupos)

`node scripts/test-http-homologacao.mjs --list` é somente catálogo:

1. Login por HTTP, get-session e sessão persistida.
2. Página protegida sem sessão redireciona ao login.
3. Owner abre clientes/tarefas/publicações de A sem IDs de B/C.
4. Owner C abre seus dados sem IDs de A/B e não seleciona A.
5. Viewer acessa leitura.
6. Troca para B negada; quota e A permitidas para Owner A.
7. Criação arbitrária de organização bloqueada.
8. Signup público desabilitado e sem usuário residual.
9. Primeiro acesso redireciona e impede seleção de organização.
10. Sign-out invalida sessão.
11. Proposta fictícia continua 404.

O HTTP reconstrói o app com ambiente isolado e inicia seu próprio servidor em `127.0.0.1:3002`. Recusa porta ocupada e não usa servidor preexistente. Redirects não são seguidos automaticamente. Aprovações concorrentes, mutações RBAC e falhas transacionais estão no harness PostgreSQL; **não afirmar que esses fluxos já foram cobertos por POST/Server Actions via HTTP ou E2E visual**.

## Ambiente, privilégios e interrupção

- URLs construídas pelo launcher, sem parâmetros de host/banco: runtime e migrator exclusivamente em `127.0.0.1:5432/nvhub_homologacao`, pool de uma conexão cada. Não há caminho para Supabase, Railway ou `ecommerce`.
- Filho recebe allowlist de variáveis do Windows. `DATABASE_URL`, `DIRECT_URL`, `PG*`, `NODE_OPTIONS` e segredos de produção herdados não substituem a conexão. Chaves dos `.env` do projeto são inventariadas em memória e neutralizadas no ambiente do app para impedir fallback do Next.
- Antes de consumir autorização, reconferir digest, schema, identidade física, identidade SQL, marcador, histórico e privilégios das duas conexões. Repetir a inspeção somente leitura após a suíte.
- Runtime: LOGIN, limite 8, CONNECT/USAGE e DML explícito nas 13 tabelas; sem CREATE, TEMP, TRUNCATE, TRIGGER, REFERENCES, ownership, privilégios administrativos ou acesso ao histórico/marcador de escrita. Migrator: limite 3, CREATE somente public e ownership das tabelas; não é role administrativa nem credencial do servidor HTTP.
- Um claim exclusivo `.homologacao/gate2c-active-run.json` impede duas suítes/provisionamentos simultâneos. Não apagar manualmente claim ou recibos para forçar repetição. Falhas preservam evidências e o namespace para investigação.
- Autorizações duram uma hora e têm operação/UUID próprios. Flags não substituem aprovação humana. Não executar os comandos abaixo antes dessa aprovação.
- Timeouts de queries/locks, HTTP e processos abortam divergências. Wrapper encerra somente sua árvore de processos em timeout; jamais mata PostgreSQL ou processos por nome.
- O Plan administrativo confere hash, owner/group/DACL/SACL/herança do HBA antes/depois, sem alteração ou reload. As suítes não possuem operações de HBA/ACL/SACL.

## Comandos definitivos — para revisão, ainda não autorizados

Executar em PowerShell administrativo no diretório do projeto. Senhas somente nos prompts ocultos. Não iniciar transcrição de terminal nem depuração de variáveis de ambiente.

### 1. Inspeção atual, autorizada por ser somente leitura

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\gate2c-postgresql-local.ps1' -Mode Plan
```

O resultado atual esperado é `blocked-runtime-dml`. Após grants, `prepared-runtime-authentication-pending`; a autenticação runtime será comprovada pelo preflight de ambas as roles antes das fixtures.

### 2. Concessão mínima — requer autorização específica para grants

```powershell
$gate2cGrantApproval = [guid]::NewGuid()
& 'E:\0. Projetos\NV-Hub\scripts\grant-gate2c-runtime.ps1' -AuthorizedRuntimeGrants -ApprovalId $gate2cGrantApproval
```

Prompts: migrator para Plan inicial; postgres para **GRANT DML nas 13 tabelas, somente no banco de homologação**; migrator para Plan posterior. O wrapper limpa/restaura variáveis libpq, registra baseline de privilégios e autorização exclusiva antes de escrever. SQL repete identidade física via `pg_control_system()`, identidade SQL, marcador, digest completo do histórico, isolamento e ausência de privilégios administrativos na mesma transação dos grants. Não concede acesso ao histórico, CREATE, default privileges ou privilégios em outros bancos. Se já configurado, retorna sem repetir grants. Falha: parar, manter recibo e não repetir automaticamente.

### 3. PostgreSQL — requer autorização Gate 2C e fault injection

```powershell
$gate2cIntegrationRun = [guid]::NewGuid()
$gate2cIntegrationApproval = [guid]::NewGuid()
& 'E:\0. Projetos\NV-Hub\scripts\gate2c-run-local.ps1' -Operation Integration -RunId $gate2cIntegrationRun -ApprovalId $gate2cIntegrationApproval -AuthorizedGate2C -AuthorizedFaultInjection
```

Esperado: 23 `PASS PostgreSQL` e `POSTGRESQL_INTEGRATION_OK: 23 grupos`, seguido de recibo `<approval>-execution-verified.json` após postflight. O launcher não salva senhas nem arquivo `.env`. Guardar os UUIDs para limpeza e evidências.

### 4. Planejar e autorizar a limpeza do mesmo run

```powershell
$gate2cCleanupPlan = [guid]::NewGuid()
& 'E:\0. Projetos\NV-Hub\scripts\gate2c-run-local.ps1' -Operation CleanupPlan -RunId $gate2cIntegrationRun -ApprovalId $gate2cCleanupPlan
```

CleanupPlan executa somente leitura e não consome autorização nem cria arquivos. Rever contagens antes de aprovar a exclusão:

```powershell
$gate2cCleanupApproval = [guid]::NewGuid()
& 'E:\0. Projetos\NV-Hub\scripts\gate2c-run-local.ps1' -Operation CleanupApply -RunId $gate2cIntegrationRun -ApprovalId $gate2cCleanupApproval -AuthorizedGate2C
```

### 5. HTTP em run novo — somente após limpeza e autorização

```powershell
$gate2cHttpRun = [guid]::NewGuid()
$gate2cHttpApproval = [guid]::NewGuid()
& 'E:\0. Projetos\NV-Hub\scripts\gate2c-run-local.ps1' -Operation Http -RunId $gate2cHttpRun -ApprovalId $gate2cHttpApproval -AuthorizedGate2C
```

Esperado: 11 `PASS HTTP`, `HTTP_AUTHENTICATED_OK: 11 grupos` e recibo de postflight. Repetir CleanupPlan/CleanupApply com **`$gate2cHttpRun`**, UUIDs de autorização novos e autorização de limpeza. Ao final, repetir o Plan administrativo da etapa 1 para evidenciar HBA integral preservado, schema e histórico inalterados.

## Limpeza e recuperação

A limpeza exige claim correspondente ao UUID e ao marcador, autorização própria e preflight completo. Dentro de transação SERIALIZABLE, obtém locks curtos das 13 tabelas da aplicação, verifica fronteiras nos dois sentidos e só então exclui por listas exatas de organizações/usuários do run. Registros criados pelas actions com UUID aleatório ficam no escopo das organizações sintéticas. Sessões/contas são limitadas aos usuários; verifications, aos e-mails sintéticos exatos. Não há DELETE global, TRUNCATE, reset, DROP SCHEMA, DROP DATABASE ou acesso ao histórico.

Bloquear exclusão se houver relações com usuários/organizações externos, relações tenant inconsistentes ou função/trigger de fault injection remanescente. A checagem inclui CASCADE, SET NULL e referências de aplicação sem FK. `responsibleUser` costuma ser nome de exibição: só é tratado como referência quando contém ID de usuário real. Validar contagens zeradas antes do COMMIT; qualquer falha reverte todas as exclusões. Remover claim somente após sucesso e gravação do resultado. Os recibos de autorização permanecem.

Em caso de falha:

1. Parar a execução; não repetir fixture/run/autorização, não apagar claim, não rodar seeds gerais ou limpeza abrangente.
2. Preservar recibos, UUID, último grupo concluído e erro sanitizado. Identificar se a transação de fixture reverteu ou se grupos anteriores já gravaram dados.
3. Executar somente Plan e CleanupPlan, com aprovação renovada de inspeção quando necessário. Se houver trigger/função remanescentes, inspecionar definição, owner, nome e condição exatos antes de propor remoção específica. **Nunca DROP por prefixo ou varredura automática.**
4. Após diagnóstico e autorização de limpeza, excluir apenas o namespace daquele run. Se houver contaminação externa, não prosseguir automaticamente; preservar registros para revisão.
5. Grants são transacionais: erro anterior ao COMMIT não concede permissões parciais. Se concedidos, reversão exige autorização separada, preflight e comparação com o baseline `<approval>-runtime-grants.json`: revogar apenas privilégios recém-concedidos nas 13 tabelas, preservando permissões anteriores. Não alterar roles, marcador, outras bases ou HBA.
6. Não restaurar o dump **anterior às migrations** para limpar testes; isso apagaria o Gate 2B. Não executar `migrate reset` nem alterar `_prisma_migrations`.

## Riscos e limites remanescentes

- Runtime sem DML é bloqueio atual confirmado, não falha de credencial nem de migration. Autenticação runtime e todos os grupos reais ainda pendem.
- Isolamento tenant é aplicado pelas políticas/actions. A role compartilhada runtime tem DML em todas as organizações deste banco; esta preparação não implanta RLS. Credencial runtime jamais deve ir ao navegador.
- FKs simples não garantem consistência de tenant entre task/client/note/publication; testes validam bloqueios da aplicação. `responsibleUser` é texto sem FK.
- Exclusão de usuário pode apagar auditorias por CASCADE. Cleanup verifica fronteiras e remove explicitamente somente auditorias sintéticas; não é rotina de exclusão de usuários reais.
- Interrupção forçada pode deixar dados e trigger temporário; recuperação exige inspeção e autorização. A limpeza envolve locks de tabela curtos, exclusivamente neste banco, podendo bloquear outra sessão local durante a transação.
- Ambiente de subprocessos é isolado; esta etapa não configura firewall nem sandbox de rede no SO. Nenhuma conexão remota foi feita na preparação. Não se afirma isolamento físico de rede da instância.
- Strings gerenciadas de senhas podem permanecer temporariamente na memória até GC; BSTRs e buffers de transporte são limpos. Administradores locais continuam capazes de inspecionar processos. Nenhuma persistência de credenciais é necessária para este runner.

## Testes realizados nesta preparação

- 40 cenários Gate 2C em memória, sem PrismaClient, sockets ou SQL real: identidade, permissões, três tenants, colisões, scopes, claim, limpeza/rollback e launcher.
- 52 guards gerais + 39 guards locais; 71 cenários Gate 2B; 59 cenários de segurança, todos sem banco.
- Transporte externo: 13 testes por runtime; identidade física/parser: 23 por runtime, PowerShell 5.1 e 7.6.5.
- Wrappers Gate 2C: 10 verificações por runtime de parsing/rejeição antes de prompts/SQL.
- Harness: 21 módulos compilados e verificados sem imports executados; catálogos de 23 grupos PostgreSQL e 11 HTTP; isolamento de 11 chaves `.env` no carregamento Next, sem conexão.
- Plan administrativo realizado pelo usuário: somente READ ONLY, nove migrations/identidades/schema confirmados e runtime DML ausente. Isso não equivale a teste funcional aprovado.

## Critérios objetivos para aprovar Gate 2C

1. Nova autorização explícita define grants, testes sintéticos, fault injection e limpeza como escopos revisados; nenhum outro ambiente está incluído.
2. Plan válido, runtime com somente DML necessário, autenticação de ambas as roles e preflight sem divergências.
3. Nove migrations/checksums e schema idênticos antes/depois; HBA hash/descritor integral preservados.
4. 23/23 grupos PostgreSQL e 11/11 HTTP aprovados, com recibos de postflight; nenhum caso ignorado, falha ou retry para ocultar erro.
5. A/B/C isoladas nas leituras, A/B e A/C protegidas nas mutações, RBAC/primeiro acesso/tokens/concorrência/auditoria/FK satisfazem as assertions.
6. Limpeza autorizada de ambos os runs com contagens finais zero, sem efeito fora do namespace e sem trigger/função temporários ou servidor do teste remanescentes.
7. Nenhuma seed geral, migration adicional, mudança global, conexão de produção, deploy, commit ou push. E2E visual continua etapa distinta.

## Arquivos preparados ou ajustados nesta rodada

`scripts/gate2c-postgresql-local.ps1`, `scripts/grant-gate2c-runtime.ps1`, `scripts/gate2c-run-local.ps1`, `scripts/gate2c-run-local.mjs`, `scripts/cleanup-gate2c-local.mjs`, `scripts/homologacao/gate2c-local.mjs`, `scripts/homologacao/cleanup-local.mjs`, `scripts/homologacao/synthetic.mjs`, `scripts/homologacao/guard.mjs`, `scripts/homologacao/grants-postgres-local.sql`, `scripts/gate2b-postgresql-local.ps1`, `scripts/gate2b-postgresql-local.mjs`, `scripts/test-integration.mjs`, `scripts/test-http-homologacao.mjs`, `scripts/test-gate2c-local.mjs`, `scripts/test-gate2c-runtime.ps1`, este roteiro, evidência Gate 2C e atualização do status do Prompt 01.3/roteiro histórico Gate 2B. Nenhum arquivo Prisma ou migration alterado nesta rodada.
