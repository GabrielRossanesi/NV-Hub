# PostgreSQL local de homologação — NV Hub — 12/10/2026

> Histórico da preparação inicial. Bootstrap/isolamento já concluídos; não executar novamente as etapas de criação/publicação HBA deste documento. O Plan do Gate 2B foi aprovado, sem migrations executadas. O procedimento vigente exclusivo das nove migrations locais está em `gate2b-migrations-postgresql-local-2026-10-12.md`; Apply aguarda autorização própria.

## Limite desta rodada

Somente inspeção e preparação em arquivos. **Nenhum banco, role, marcador, grant, senha, migration ou dado sintético foi criado/alterado no PostgreSQL.** Todos os passos de escrita abaixo são propostas para autorização posterior. Não executar o bootstrap durante a primeira rodada do Prompt 01.3.

Produção: Vercel → Supabase. Homologação proposta: aplicação local → Prisma/Better Auth → `127.0.0.1:5432/nvhub_homologacao`. Railway histórica e credenciais produtivas ficam fora dessa execução. Suporte Supabase preservado em `config/homologacao.example.json`, modo `supabase-isolated`; a alternativa é `postgres-local`.

## 1. Identificar a instância — leitura

Instância observada: serviço `postgresql-x64-16`, PostgreSQL instalado em `C:\Program Files\PostgreSQL\16`, diretório `data`, porta 5432. Identificador físico **7616508317758416964** obtido por `pg_controldata`; não é senha. PID do serviço e PID do postmaster diferem: `pg_ctl.exe` mantém o serviço e o processo `postgres.exe` possui a porta. PIDs são transitórios.

Na raiz do projeto, em PowerShell interativo:

```powershell
.\scripts\inspect-postgresql-local.ps1
```

O wrapper confere serviço, caminho, PID da porta e identidade física **antes** de abrir `psql`. Usa somente `127.0.0.1`, maintenance database `postgres`, role administrativa `postgres`, `-X -W -q -A -t`, arquivo SQL controlado e `ON_ERROR_STOP`. A senha é digitada no prompt oculto; não enviar pelo chat, argumento, arquivo, variável `PGPASSWORD` ou histórico.

A conexão impõe `default_transaction_read_only=on`; o SQL abre `BEGIN READ ONLY` e termina com `ROLLBACK`. Apenas catálogos/metadados, nunca tabelas de aplicações. Variáveis `PG*` herdadas são temporariamente removidas e restauradas no shell do script. Não existe fallback remoto.

Resultado: `.homologacao/local-inspection.json`, ignorado e fora do deploy. Só é salvo após validar tipos, versão 16, identificador físico, usuário, banco, IPv4, porta e caminhos efetivos de dados/configuração/HBA. Campos divergentes são informados pelo nome, sem imprimir valores nem resposta bruta.

### Contrato de saída e correção do IPv4

O SQL retorna um único objeto JSON. `host(inet_server_addr())` fornece o IPv4 sem máscara; `inet_server_addr()::text` acrescentava `/32` e causava rejeição indevida. [PostgreSQL 16: funções de rede](https://www.postgresql.org/docs/16/functions-net.html).

`PGCLIENTENCODING=UTF8` e `ProcessStartInfo.StandardOutputEncoding` UTF-8 estrito evitam depender de ANSI/OEM, `$OutputEncoding`, tabelas visuais, separadores ou concatenação de linhas do PowerShell. Stdin/stderr permanecem no console para a senha; somente stdout estruturado é capturado. Cabeçalhos, JSON concatenado, campos ausentes, tipos errados e destinos diferentes continuam bloqueados. Caminhos Windows absolutos equivalentes aceitam `/` ou `\`, caixa e separador final, sem aceitar outro diretório. Teste offline: `.\scripts\test-postgresql-local-inspection.ps1`.

## 2. Conferir autenticação — leitura

O arquivo em disco tinha seis regras, todas `scram-sha-256`: local, IPv4 e IPv6 para conexões normais e replicação; sem `trust` nem includes ativos. Inspecionar também `pg_hba_file_rules` pelo wrapper: ordem, arquivos incluídos, método e presença de erros; não exportar `options`, hashes ou conteúdo de `pg_authid`.

Qualquer `trust`/erro interrompe o procedimento e exige orientação. Não reparar automaticamente. A leitura em disco é evidência parcial; confirmação SQL autentica o destino e mostra o HBA efetivamente apontado. No Windows, mudanças no HBA afetam novas conexões sem reinício; isso torna essencial revisar a ordem antes de qualquer alteração futura. [HBA PostgreSQL 16](https://www.postgresql.org/docs/16/auth-pg-hba-conf.html).

## 3. Conferir exposição de rede — leitura

Foram observados `listen_addresses='*'`, listeners `0.0.0.0:5432` e `[::]:5432`. Os perfis de firewall estão habilitados, mas a inspeção detalhada dos filtros de porta retornou acesso negado. Não há prova de bloqueio remoto completo. O HBA observado permite somente loopback; escuta ampla, isoladamente, não prova autenticação remota possível.

Recomendação futura: confirmar dependências de outros aplicativos e considerar restringir `listen_addresses` a `127.0.0.1,::1`, além de revisar regras efetivas de firewall como administrador. Isso exige autorização própria; **não alterar rede, reiniciar ou parar o serviço nesta rodada**. Não abrir 5432 para rede pública.

## 4. Inventariar bancos e roles — leitura

O JSON contém somente nome, owner, encoding, conexão, template e tamanho aproximado dos bancos; nomes e flags relevantes das roles. Não contém hashes, senhas ou linhas de aplicações. Confirmar se `nvhub_homologacao` e as duas roles propostas já existem.

Se qualquer nome existir, parar: identificar owner/finalidade e obter autorização específica. Não reutilizar automaticamente. Ausência de resultado autenticado significa **existência desconhecida**, não banco vazio. A consulta manual informada pelo usuário confirmou servidor 16.15/usuário/banco maintenance/IPv4/porta; não inventariou os demais bancos/roles nem o identificador SQL.

Atualização de 12/10/2026, snapshot 14:57:52 UTC−03: inspeção estruturada concluída e validada. Identidade SQL 7616508317758416964 confirmada; seis regras SCRAM sem trust/erros; bancos existentes ecommerce/postgres/template0/template1. Banco nvhub_homologacao e roles nvhub_homolog_runtime/nvhub_homolog_migrator ausentes. Apenas postgres tem LOGIN. Ecommerce e demais bancos serão preservados. O próximo passo depende de autorização para bootstrap e prefixo HBA das novas roles; nenhum deles foi executado.

## 5. Aprovar banco exclusivo — escrita futura

Exigir inventário autenticado concluído, identidade exata, ausência dos três nomes e autorização explícita de bootstrap restrita à instância **7616508317758416964**. O SQL preparado recusa colisões, outro servidor, versão, usuário, banco maintenance ou HBA inseguro. Não usa `IF NOT EXISTS` para mascarar ownership desconhecido. Banco novo fica pertencente ao administrador; migrator não recebe ownership do banco.

## 6. Roles limitadas e isolamento entre bancos — escrita futura

`nvhub_homolog_runtime` e `nvhub_homolog_migrator`: sem superuser, CREATEDB, CREATEROLE, REPLICATION, BYPASSRLS ou memberships. Inicialmente `NOLOGIN`; runtime recebe DML nas 13 tabelas somente depois das migrations. Migrator recebe CREATE apenas no schema `public`, para possuir objetos que migrar. Nenhum dos dois recebe CREATE/TEMP no banco, ownership do marcador ou privilégios globais de leitura.

**Limitação do cluster compartilhado:** `PUBLIC` normalmente tem CONNECT em outros bancos; roles novas também o herdam. Não revogar CONNECT de PUBLIC em bancos preexistentes, pois afetaria outros aplicativos. [Privilégios PostgreSQL 16](https://www.postgresql.org/docs/16/ddl-priv.html).

Preparada a proposta `config/homologacao-postgres-local.hba.example`: quatro regras no início do HBA permitem somente essas roles no banco novo via IPv4 local e rejeitam todos os demais destinos, incluindo IPv6/local. Preserva as regras dos usuários existentes. **Aplicar esse prefixo exige autorização específica para HBA e revisão administrativa**, além da autorização para criar banco/roles. Não foi aplicado. Se essa alteração não for autorizada, manter Gate 2A bloqueado e avaliar uma instância separada mediante nova autorização.

## 7. Bootstrap e marcador — escrita futura

Depois da autorização e da revisão/aplicação manual do prefixo HBA, abrir `psql` interativo:

```powershell
& 'C:\Program Files\PostgreSQL\16\bin\psql.exe' -X -W -h 127.0.0.1 -p 5432 -U postgres -d postgres
```

Dentro do `psql`, apenas depois de preencher uma UUID v4 própria no lugar indicado:

```text
\set bootstrap_approved APPROVED_LOCAL_BOOTSTRAP_ONLY
\set database_identity 'SUBSTITUIR_POR_UUID_V4_EXCLUSIVA'
\i 'E:/0. Projetos/NV-Hub/scripts/homologacao/bootstrap-postgres-local.sql'
```

O arquivo cria banco/roles/schema de controle/marker; verifica isolamento antes de solicitar `\password` oculto e habilitar LOGIN. **Contém escrita e não foi executado.** Um bootstrap interrompido pode deixar objetos parciais e roles NOLOGIN: analisar catálogos e obter autorização de recuperação, sem rerodar cegamente, apagar objetos ou usar CASCADE.

O marcador vincula UUID, `postgres-local`, ambiente, banco e identidade física. A função administrativa `inspect_instance()` retorna somente identidade/versão/endereço/porta e booleanos de isolamento. Sem argumentos, `SECURITY DEFINER`, search_path fixo, sem EXECUTE para PUBLIC; schema/tabela/função pertencem ao administrador. Não concede execução direta de `pg_control_system()` nem leitura global de arquivos às roles. Seu SQL ainda precisa de validação real futura; revisão estática não certifica execução.

## 8. Credenciais privadas — preparação local futura

Copiar manualmente templates para `.homologacao/authorization.local.json` e `.env.homologacao.local`. Restringir ACLs ao responsável e administradores autorizados, conferir herança no Windows e não compartilhar valores. Não modificar `.env`/`.env.local` existentes.

Manifesto: identidade do banco igual ao marcador; instância exata; isolamento confirmado; digest revisado; origem `http://127.0.0.1:3002`; UUIDs da aprovação e namespace `runId`; responsável; horário UTC; prazo máximo de quatro horas; somente operações autorizadas. Templates deliberadamente inválidos, flags falsas e escopos vazios.

URLs distintas para runtime/migrator, banco e porta exatos, schema public, connection_limit=1, sem `pgbouncer`. `sslmode=disable` somente no loopback explicitamente aprovado; não copiar para Supabase. Senhas percent-encoded nas URLs, próprias e sem role postgres. Segredo Better Auth exclusivo de ao menos 32 caracteres e senha sintética exclusiva.

Os runners neutralizam todas as chaves encontradas nos arquivos de ambiente antes do carregamento automático Next/Prisma e usam allowlist de variáveis do sistema. Não herdam `PG*`, credenciais Vercel, integração ou HOMOLOG_* em filhos. `NVHUB_HOMOLOGATION=1` remove as duas origens Vercel fixas somente no modo de testes; produção preserva comportamento anterior. Cookies/sessões HTTP reais continuam pendentes.

## 9. Validar o destino — leitura após bootstrap autorizado

```powershell
npm.cmd run homolog:inventory
npm.cmd run homolog:check -- inspect
npm.cmd run homolog:inspect
```

`check` não conecta. `inspect` confirma ambas as conexões em READ ONLY: identidade física ao vivo, marcador, HBA ordenado, roles/owners/privileges, schema e histórico. Host/nome do banco sozinhos não aprovam o destino. Configuração privada ausente, autorização expirada, endpoint produtivo, identidade/role/marcador divergente ou grants excessivos bloqueiam.

## 10. Autorizar migrations e grants — escrita futura separada

Banco novo: `schemaState=empty`, nenhuma relação em public. Revisar inventário das nove migrations e digest atual `932b0aa7fa56a78166943f5be347833bc0c86f2ef774f2b266438b2caf9496f4`; recalcular se qualquer arquivo mudar. Emissão de autorização `migrate` antes de:

```powershell
npm.cmd run homolog:check -- migrate
npm.cmd run homolog:migrate
```

Usa somente `prisma migrate deploy`. A nona migration apenas remove NOT NULL de `audit_log.userId`; FK CASCADE para user permanece. Preflight não é detector completo de drift.

Após nove entradas/checksums concluídos, aplicar `scripts/homologacao/grants-postgres-local.sql` em `psql` administrativo conectado **ao banco novo**, sob autorização própria, com `database_identity` correto e `grants_approved=APPROVED_LOCAL_RUNTIME_GRANTS`. Não dar privilégios de histórico/TRUNCATE/TRIGGER ao runtime. Atualizar manifesto para `existing`, revisar schema e conceder `inspect` para conferência completa:

```powershell
npm.cmd run homolog:inspect
node scripts/homologacao.mjs diff
```

`diff` usa comparação de catálogo com schema Prisma, sem shadow database, por conexões injetadas/guardadas e sem URLs em argumentos. Diferenças/erro bloqueiam; não corrige automaticamente. Constraints, FK, índices, triggers e ownership devem ser revisados também. Banco preexistente exige autorização específica e investigação antes de qualquer migration; o bootstrap nunca o reutiliza.

## 11. Provisionar massa — escrita futura separada

Autorizar `provision`, namespace UUID próprio e prazo; executar `npm.cmd run homolog:provision`. Reutiliza massa do Prompt 01.2: organizações A/B/suspensa/flags/quota, nove usuários incluindo owner/admin/member/viewer/outsider/operador/primeiro acesso, clientes, tarefas/notas, publicações/tokens. Emails `example.invalid`, assets locais. Não usa dados reais, truncate ou limpeza global.

## 12. Suites reais — escrita futura separada

Autorizar `integration` **e** `fault-injection` para namespace fresco; autorizar `http` separadamente. `test:integration` e `test:http` também provisionam suas massas; usar runId próprio em cada suíte para evitar que um reprovisionamento altere resultados da outra.

```powershell
npm.cmd run test:integration
npm.cmd run test:http
```

Integração: 21 grupos preparados com Prisma/Better Auth/hash/transações reais; duas cargas de módulos e pools independentes, PIDs distintos. Headers fora do Next são adaptados via AsyncLocalStorage. Novo caso de sessão revogada pausa a entrega de um SELECT **real** no harness, revoga/commita em outro pool e libera a action; não injeta resultados de fixtures nem modifica o hash. Esse coordenador de agendamento é instrumentação de teste, não execução HTTP.

Quota final, primeira senha concorrente, revogação durante operação, decisões públicas opostas, aprovação repetida, falha real de auditoria/rollback, renovação de token e IDs de outro tenant estão preparados. Fault injection usa trigger restrito à publicação sintética e cleanup em finally; interrupção abrupta exige revisão e autorização de limpeza específica. HTTP: 10 grupos, servidor filho próprio em loopback, cookies reais em memória; E2E visual continua separado e pendente.

## 13. Verificar resultados

Sem banco: `node scripts/check-homolog-preparation.mjs` executa tipagem/lint/planner/59 fixtures/91 guards/Prisma/harness/sintaxe, inventário, isolamento, generate/build sintéticos e smoke `/login`/`/proposta/p1`. Usa porta 1; não chama migrations/seeds/suites reais. Logs privados em `.homologacao/regression`; evidência sanitizada em `docs/evidencias/regressao-prompt-01-3-2026-10-12.json`. `git diff --check` e parser PowerShell complementam a revisão.

Após autorização real: registrar cada caso aprovado/falho, namespace, horários, checksums, evidência de concorrência, histórico/FK, comparação schema, auditoria/rollback e HTTP. Não publicar cookies/tokens/URLs. Falha bloqueia Gate 2B, mesmo que fixtures/build passem. Homologação local não certifica RLS/Data API, pooler, SSL, backups ou Vercel produtivos.

## 14. Revogar autorizações temporárias

Ao concluir ou interromper, retirar escopos do manifesto privado e expirar a aprovação; preservar recibos de operações consumidas. Não apagar recibos para repetir a mesma autorização. Cada operação mutável consome recibo antes da escrita e também após falha exige nova aprovação. Credenciais privadas podem ser removidas localmente conforme política de retenção; revogação/rotação de LOGIN/senha/grants no PostgreSQL exige autorização separada.

## 15. Encerrar conexões e processos de teste

Runners desconectam seus PrismaClients em finally; HTTP encerra apenas o filho que criou. Não usar `Stop-Service`, `pg_ctl stop`, restart ou kill genérico. Se interrupção deixar processo/conexão/trigger, identificar PID/banco/namespace e aprovar cleanup restrito. **Manter o serviço PostgreSQL e demais aplicações em execução.**
