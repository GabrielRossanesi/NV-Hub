# Gate 2B — preparação das nove migrations locais — 12/10/2026

> **Atualização posterior:** Gate 2B concluído e verificado pelo usuário; nove migrations aplicadas, digest preservado, nenhuma seed. Recibo `gate2b-9a46da11-feb1-4c33-a44f-21557c405a47`, catálogo `after.json` e backup conferidos offline na preparação do Gate 2C. Plan READ ONLY do Gate 2C confirmou novamente nove migrations e schema em 12/10 às 21:27 (-03). **Não repetir Apply, bootstrap ou recuperação HBA.** A descrição abaixo registra a preparação histórica. Roteiro vigente: `gate2c-preparacao-postgresql-local-2026-10-12.md`.

Estado: revisão estática concluída e **Plan administrativo aprovado pelo usuário**. Destino confirmado `127.0.0.1:5432/nvhub_homologacao`, instância `7616508317758416964`, marcador `85d36568-0231-442b-a999-2553f0d2b8cb`. Histórico Prisma ausente, zero migrations aplicadas, privilégios mínimos do migrator e HBA/descritor completo conferidos. **Não executar Apply antes de nova autorização explícita.** Bootstrap e recuperação de ACL estão encerrados e não serão repetidos.

## Evidências e prontidão

O Plan informado pelo usuário retornou `ready-for-first-deploy`, `physicalIdentityVerified=true`, `sqlIdentityVerified=true`, `markerVerified=true`, `minimalMigratorPrivilegesVerified=true`, `historyExists=false`, `finishedMigrations=0`, `postgresqlMigrationsExecuted=false`, `seedsExecuted=false` e `hbaFullDescriptorAndHashUnchanged=true`.

O agente confirmou identidade física/serviço/porta somente leitura, hash atual do HBA e revisão offline. Não recebeu senhas nem abriu conexão SQL. A inspeção autenticada/SACL real dependeu do terminal administrativo do usuário. Essa distinção consta nas evidências; não atribuir ao agente uma leitura independente da SACL.

- Prisma CLI e Client instalados: **6.19.3**, verificados pelo runner; atualização exige revisão.
- Digest das nove migrations: `932b0aa7fa56a78166943f5be347833bc0c86f2ef774f2b266438b2caf9496f4`.
- SHA-256 schema Prisma: `5e555953e1bbbf0791c91fcd5040b5d75308a2bd0b0df5903d69ff5becad5f05`.
- SHA-256 migration_lock.toml: `99836963713b4f5b269ad49af0ed3d7b0b2e336115c2f92dc9ac683d139d0900`.
- SHA-256 HBA preservado: `918d201a6932c62570c8e2871a63a253fad49255d78dde0e0c78960675799d31`.
- Nove SQLs inalterados; provider PostgreSQL; ordem lexicográfica por timestamp validada.
- Modelo final analisado: **13 tabelas, 142 colunas, 13 PKs, 25 índices explícitos e 17 FKs**. Incluindo os índices das PKs, são 38 índices de aplicação; a tabela e o índice de histórico Prisma são adicionais.
- `prisma validate` e geração offline `migrate diff --from-empty --to-schema-datamodel --script` passaram. Definições finais de colunas/defaults/nullability, PKs, índices e FKs da sequência correspondem às definições geradas pelo schema Prisma. SQL gerado não foi executado. Essa análise limitada não substitui a aplicação real no PostgreSQL.

## Migrations na ordem aprovada

| Ordem | Diretório | Operações e dependências |
| --- | --- | --- |
| 1 | 20260702205839_init_saas | Cria user, session, account, verification, organization, member, invitation, organization_feature e audit_log; 9 PKs, 5 índices únicos, 8 FKs CASCADE. Base para todas as demais. |
| 2 | 20260703012310_add_client_model | Cria client, PK, 2 índices e FK organizationId → organization com CASCADE. Depende de 1. |
| 3 | 20260703012408_add_responsible_user_to_client | Adiciona client.responsibleUser TEXT nullable, sem FK. Depende de 2. |
| 4 | 20260703013336_add_task_models | Cria task e task_note, 2 PKs, 8 índices e 6 FKs. Organização/tarefa usam CASCADE; cliente/usuários opcionais usam SET NULL. Depende de 1 e 2. |
| 5 | 20260703165426_add_admin_user_security | Adiciona organization.archivedAt/archivedBy e user.mustChangePassword NOT NULL DEFAULT false/passwordChangedAt. Depende de 1. |
| 6 | 20260703205531_add_publications | Cria publication, PK, 1 índice único de approvalToken e 3 índices comuns; organização CASCADE, cliente SET NULL. Depende de 1 e 2. |
| 7 | 20260703214813_add_publication_management_fields | Adiciona publication.archivedAt, archivedBy e channels JSONB, todos opcionais. Depende de 6. |
| 8 | 20260929120000_supabase_read_indexes | Adiciona 6 índices em session, account, verification, member e audit_log. SQL PostgreSQL padrão; nenhum endpoint, serviço ou extensão Supabase. Depende de 1. |
| 9 | 20261008120000_external_audit_actor | `ALTER TABLE audit_log ALTER COLUMN userId DROP NOT NULL`; mantém FK userId → user e ON DELETE CASCADE. Depende de 1; fecha o modelo atual. |

Nenhuma migration contém DROP TABLE/COLUMN/SCHEMA/DATABASE, TRUNCATE, DELETE, INSERT, UPDATE de linhas, CREATE EXTENSION, comandos de rede, alteração de roles/bancos/HBA ou privilégios globais. A nona remove uma restrição NOT NULL; não remove coluna, FK ou dados.

## Riscos e compatibilidade

1. Não há BEGIN/COMMIT explícitos nos arquivos. Não há garantia de atomicidade das nove migrations como conjunto. Falha pode deixar migrations anteriores concluídas, entrada de histórico sem finished_at e/ou objetos parciais. Não editar os SQLs para envolver transações: isso mudaria checksums já revisados. [Arquitetura do Prisma Migrate](https://github.com/prisma/prisma-engines/blob/main/schema-engine/ARCHITECTURE.md).
2. CREATE INDEX comum e ALTER TABLE podem adquirir locks. Nesta primeira aplicação não existem tabelas/dados de aplicação; ainda assim executar sem outros consumidores/admins alterando o banco. Campos NOT NULL novos têm default onde necessário. Nenhum índice CONCURRENTLY ou recurso de outra versão foi identificado.
3. FK audit_log.userId com CASCADE apaga auditorias vinculadas ao excluir um usuário; tornar nullable não muda essa política. A retenção de auditoria deve ser revisada em mudança futura, sem alterar esta sequência histórica.
4. publication tem índice único e índice comum nas mesmas colunas approvalToken: possível redundância de custo de escrita/armazenamento. Preservar nesta rodada; qualquer remoção exige migration futura própria.
5. As FKs simples de organização/cliente não garantem, sozinhas, que objetos relacionados pertençam ao mesmo tenant. Isso exige validação funcional de autorização/isolamento nas suítes futuras; aprovação de schema não aprova isolamento funcional.
6. UUIDs de `@default(uuid())` e updatedAt são geridos pelo Prisma; IDs TEXT e updatedAt não possuem defaults SQL equivalentes em todos os modelos. Escritas SQL manuais futuras precisam respeitar isso; não executar fixtures nesta etapa.
7. `migrate deploy` não é detector de drift. O runner exige banco inicial vazio e verifica catálogo/checksums após aplicar, além de diff datasource → datamodel sem shadow database. A comparação Prisma cobre recursos suportados por ele. [CLI migrate deploy](https://docs.prisma.io/docs/cli/migrate/deploy), [shadow database no Prisma 6](https://www.prisma.io/docs/orm/v6/prisma-migrate/understanding-prisma-migrate/shadow-database).
8. Um administrador concorrente ainda pode alterar catálogo/segurança entre inspeções. O handle somente leitura impede escrita/substituição do conteúdo do HBA; não oferece compare-and-swap de ACL/catalogo. A claim local serializa os runners deste procedimento, não outros administradores.
9. Backup/restore real e DDL ainda não foram executados/testados nesta preparação. O Apply futuro interrompe antes da primeira migration se o backup não puder ser criado e validado. Credenciais existem apenas na memória privada dos processos necessários; administradores do Windows continuam podendo inspecionar memória de processos.

## Comando definitivo — aguardando autorização

Em PowerShell **como administrador**, depois de autorização específica para as nove migrations locais:

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\gate2b-postgresql-local.ps1' -Mode Apply -AuthorizedMigrations -ApprovalId ([guid]::NewGuid().ToString())
```

Não executar agora. Não usar `npx`, CLI global, `migrate dev/reset/resolve`, `db push`, seed, bootstrap ou o runner genérico com configuração Supabase. Este caminho usa somente CLI instalado 6.19.3 e a role nvhub_homolog_migrator. Não solicita senha de postgres/runtime nem concede privilégios de aplicação ao runtime.

### Sequência preparada do Apply

1. Exigir flag de autorização e UUID nova; conferir serviço PostgreSQL 16/NetworkService, datadir, pg_controldata e PID da porta 5432. Locale C é aplicado somente ao processo pg_controldata. Ler HBA/descritor completo pelo handle nativo somente leitura; exigir hash/owner/grupo/DACL/SACL/herança iguais à recuperação encerrada. Não executar publicação, recuperação, reload ou alterações globais.
2. Pedir senha do migrator em Read-Host -AsSecureString. Montar URL literal `127.0.0.1:5432/nvhub_homologacao` em memória, percent-encoding da senha e opções fechadas. Não aceitar URL do shell/arquivo/argumento. Transportar JSON por stdin em bytes UTF-8; senha nunca vai a argv, logs ou arquivos.
3. Limpar ambiente herdado dos filhos por allowlist de variáveis do sistema: sem NODE_OPTIONS, PG*, variáveis Prisma de engines/configuração, credenciais Supabase/Railway/Vercel ou fallback de DATABASE_URL/DIRECT_URL. Ambos os URLs do Prisma usam a mesma role migrator local. O Client recebe datasourceUrl explícito.
4. Verificar os hashes e versões; revalidar identidade física e consultar somente READ ONLY: banco/role/endereço/porta/schema/owner, marcador exato, helper administrativo, privilégios mínimos, schemas e histórico. Exigir somente CREATE em public, LOGIN/limite 3, sem SUPERUSER/CREATEDB/CREATEROLE/REPLICATION/BYPASSRLS/INHERIT/memberships, CREATE/TEMP no banco ou escrita no controle.
5. Exigir public vazio e `_prisma_migrations` ausente. Tabela de histórico vazia, parcial, falha, desconhecida ou divergente bloqueia; não adotar automaticamente. Se as nove já estiverem completas, com checksums e catálogo exatos, retornar already-migrated sem executar deploy novamente.
6. Criar claim exclusiva `gate2b-first-deploy.claim.json` no diretório privado do bootstrap concluído. Ela é preservada mesmo em falha, impedindo repetição automática. Criar run privado gate2b-UUID, recibo e before.json. Copiar os nove SQLs/schema/lock para snapshot isolado sem .env ou prisma.config; verificar bytes/SHA-256.
7. Gerar backup lógico custom do **banco novo inteiro**, com pg_dump 16, mesma role migrator e default_transaction_read_only=on. Senha vai somente ao ambiente privado do pg_dump filho, sem persistir no shell ou .pgpass. Verificar arquivo, SHA-256, TOC e renderização data-only do marcador por pg_restore **sem --dbname**; isso não executa restore nem SQL. Guardar `before-migrations.dump` e hashes no run privado. Nenhum banco de aplicação anterior é acessado.
8. Revalidar novamente identidade física, destino SQL, marcador, privilégios, ausência de histórico e digest; conferir snapshot e backup imediatamente antes de chamar o CLI. O CLI aplica somente os SQLs copiados, por `prisma migrate deploy --schema <snapshot>` no diretório isolado.
9. Coletar after.json em READ ONLY. Exigir 9 registros únicos, nomes/checksums/ordem corretos, finished_at preenchido e rolled_back_at nulo; 13 tabelas de aplicação + histórico, ownership do migrator, colunas/defaults/nullability, PKs/índices/FKs esperados e válidos. Confirmar userId nullable em audit_log e FK CASCADE preservada.
10. Executar diff datasource → datamodel com --exit-code, sem migrations/shadow database; revalidar fonte e identidade física. Registrar recibo nine-migrations-verified. O wrapper confere HBA e descritor completo novamente antes de retornar sucesso. Se essa última conferência falhar, a execução inteira não está aprovada, mesmo que o recibo de catálogo já exista; preservar as evidências e investigar.

## Verificação posterior — somente leitura

Depois da aplicação autorizada, conferir o JSON final e o run privado. Em nova sessão administrativa:

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\gate2b-postgresql-local.ps1' -Mode Verify
```

Verify exige nove migrations completas e catálogo equivalente, além dos mesmos guards de destino/role/marcador/HBA. Não aplica migrations, não consome autorização nem executa SQL de escrita. Esperado: status nine-migrations-verified, historyExists=true, finishedMigrations=9, mesmo digest/UUIDs, postgresqlMigrationsExecuted=false **nesta verificação** e hbaFullDescriptorAndHashUnchanged=true. A aplicação anterior continua registrada no recibo Apply.

Para replanejar antes da autorização, o comando seguro continua:

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\gate2b-postgresql-local.ps1' -Mode Plan
```

## Aplicação parcial e recuperação

- Detectar por exit code diferente de zero, recibo stopped-on-failure/migrationAttempted=true, quantidade diferente de nove, finished_at ausente, rolled_back_at preenchido, checksum/nome desconhecido, objetos sem histórico ou catálogo incompatível. Os logs internos de `_prisma_migrations` podem conter detalhes: inspecioná-los localmente sob autorização, sem copiar dados sensíveis ao relatório. O runner não os exporta.
- Interromper. Não repetir Apply, remover a claim, executar reset/resolve/db push, editar checksums ou aplicar manualmente o SQL inteiro. Não presumir rollback de migrations já concluídas. Não repetir bootstrap/recuperação de ACL.
- Preservar claim, receipt, before/after quando existir, snapshot SQL e dump. Conferir hash do dump e restaurabilidade do TOC sem conectar. Fazer nova inspeção READ ONLY do banco exclusivo e reconciliar objetos/constraints/índices efetivamente criados com a primeira migration não concluída.
- Preparar decisão separada: correção para frente com SQL/migration revisada ou retorno ao estado anterior. `resolve --applied` só pode ser proposto após provar que todos os efeitos da migration correspondente existem; nunca usá-lo apenas para suprimir erro. [Recuperação de migrations Prisma 6](https://www.prisma.io/docs/orm/v6/prisma-migrate/workflows/patching-and-hotfixing).
- Retorno ao estado anterior requer autorização nova e revisão do dump. Como public era vazio, avaliar remoção **somente dos objetos de aplicação/histórico comprovadamente criados por este run**, em ordem inversa de dependência e sem remoções globais. Se dados/consumidores/objetos desconhecidos aparecerem, bloquear. Preservar banco, roles, marcador e schema de controle administrativos, HBA/ACL/SACL e todos os demais bancos. Não usar DROP DATABASE, DROP ROLE, DROP SCHEMA CASCADE, DROP OWNED ou restore global como atalho.
- Restauração do dump não é automática: objetos de controle existentes são de postgres e não devem ser sobrescritos cegamente pelo migrator. Qualquer plano de restore deve selecionar entradas e ownership apropriados, validar novamente UUID/instância e comprovar a preservação do marcador. A claim só poderá ser retirada sob autorização específica após inspeção e decisão documentada; uma nova tentativa exige UUID/autorização novos.

## Critérios objetivos

Esta etapa de migrations será aprovada somente com: autorização explícita; preflight fresco exato; backup lógico verificado; 9 migrations concluídas/checksums/ordem corretos; 13 tabelas/142 colunas/13 PKs/25 índices explícitos/17 FKs correspondentes; FK audit nullable/CASCADE correta; ownership migrator; marcador/isolações/privilégios intactos; diff sem diferenças; HBA/owner/grupo/DACL/SACL/herança/hash intactos; recibos completos e ausência de seeds/produção.

**Isso não encerra o Gate 2B funcional completo.** Grants de runtime nas tabelas novas, massa sintética, 21 grupos de integração e 10 HTTP, concorrência/auditoria/rollback e eventual E2E exigem revisão e autorizações posteriores. Nenhuma execução local certifica produção Supabase/Vercel.

## Correções de runtime e testes

A primeira rejeição física foi reproduzida: o agente herdava LANG/LC_ALL=C.UTF-8; o terminal Windows padrão retorna rótulo português em CP1252. O número era o mesmo. A captura agora impõe LANG/LC_ALL/LC_MESSAGES=C somente no pg_controldata filho, lê bytes e distingue execução falha, ID ausente/malformado/duplicado, stderr inesperado e ID realmente divergente. A saída diagnóstica não expõe o pg_control inteiro nem mensagens brutas.

A segunda falha era a atribuição StandardInputEncoding, ausente no ProcessStartInfo do .NET Framework 4.8.9345.0/PowerShell 5.1.26100.9444 e presente no .NET 10.0.11/PowerShell 7.6.5. A propriedade não é necessária: stdin é enviado diretamente em bytes UTF-8, stdout/stderr são capturados simultaneamente como bytes, e o backend Node exige UTF-8/JSON estruturado. Buffer de entrada é zerado; EOF/exit code/start failure/timeout e encerramento da árvore do processo iniciado são tratados. Nenhuma verificação de identidade foi retirada. Saída inválida do backend é bloqueada sem publicar detalhes potencialmente sensíveis.

Passaram: 23 fixtures de identidade por runtime; 13 testes de transporte por runtime (UTF-8 com caracteres especiais, CP1252 stdout/stderr, identidade correta/divergente, exit code 7, falha ao iniciar, timeout sem processo órfão e buffer zerado); 71 guards puros Gate 2B; 91 guards existentes; validate e comparação offline de schema. Nenhum teste abriu conexão SQL ou executou migrations. O Plan real foi executado pelo usuário, somente leitura. Backup, deploy, diff de catálogo migrado e restore reais ainda não executados.

Evidências: `docs/evidencias/gate2b-migrations-preparation-2026-10-12.json`, `docs/evidencias/gate2b-runtime-compatibility-2026-10-12.json` e `docs/evidencias/gate2b-execution-readiness-2026-10-12.json`.
