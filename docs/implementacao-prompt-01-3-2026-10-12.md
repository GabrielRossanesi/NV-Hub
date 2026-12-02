# NV Hub — Prompt 01.3 — 12/10/2026

> **Status atual:** Gate 2B concluído pelo usuário (`nine-migrations-verified`, nove migrations); recibo e catálogo revalidados offline. Gate 2C preparado, sem escrita: Plan administrativo confirma identidade/marcador/schema e bloqueio de DML runtime nas 13 tabelas. Grants, fixtures, testes reais e limpeza aguardam autorização própria. Roteiro atual: `gate2c-preparacao-postgresql-local-2026-10-12.md`. Os registros abaixo descrevem etapas anteriores; não repetir bootstrap, recuperação ACL ou migrations.

> Preparação do Gate 2B atualizada: Plan administrativo `ready-for-first-deploy` aprovado pelo usuário, mesma instância/marcador/digest, histórico Prisma ausente e zero migrations aplicadas. Nove SQLs e schema revisados offline, runner exclusivo local com revalidação/backup/recibos/postflight preparado. **Apply aguarda autorização específica.** Ver `gate2b-migrations-postgresql-local-2026-10-12.md` e `evidencias/gate2b-execution-readiness-2026-10-12.json`. Não repetir bootstrap, publicação HBA ou recuperação ACL.

> Atualização às 20:29 (-03:00): o bootstrap local autorizado foi concluído pelo usuário, com recibo `bootstrap-verified` no run `846bff54-f455-4e3f-ab09-863a49209d33`. Banco `nvhub_homologacao`, duas roles LOGIN/SCRAM de privilégios mínimos e marcador `85d36568-0231-442b-a999-2553f0d2b8cb` validados. Duas conexões READ ONLY e 16 rejeições HBA confirmadas; metadados dos bancos anteriores e atributos das roles anteriores preservados. HBA/hash/descritor preservados, sem publicação ou reload. Reexecução administrativa retornou `already-bootstrapped` sem escrita. **Gate 2A de bootstrap/isolamento/conexões concluído; Gate 2B e Gate 3 continuam pendentes.** Ver `retomada-bootstrap-postgresql-local-2026-10-12.md` e `evidencias/bootstrap-resume-verification-2026-10-12.json`. As seções abaixo registram a preparação anterior e seus bloqueios naquele momento; não executar os antigos planos de publicação do HBA. Migrations, seeds, grants de aplicação e testes com escrita não foram executados.

## 1. Resumo executivo

**Atualização após inspeção autenticada:** arquivo `.homologacao/local-inspection.json`, capturado em **12/10/2026 às 14:57:52 UTC−03**, lido e novamente validado offline. Confirmou identidade SQL, caminhos, SCRAM e ausência de conflitos. A instância pode receber o banco exclusivo após autorização e isolamento das novas roles; nenhum bootstrap foi executado.

Preparada homologação PostgreSQL 16 local, sem Docker, preservando Supabase. Guards, templates privados, inspeção interativa, bootstrap administrativo futuro e suites existentes foram adaptados. **Nenhuma escrita no PostgreSQL foi executada nesta rodada.** Bootstrap, migrations, grants, senhas, massa, integração/HTTP autenticados, HBA/rede, restore e produção não foram alterados/executados.

Durante a rodada o usuário executou o wrapper somente leitura e relatou rejeição indevida do destino. A causa foi identificada e corrigida: `inet_server_addr()::text` acrescenta `/32`, diferentemente da apresentação visual do tipo inet. Agora o SQL usa `host(inet_server_addr())`. A validação continua exigindo `127.0.0.1`, porta, banco maintenance, role, versão, caminhos e identificador físico exatos. [PostgreSQL: funções de rede](https://www.postgresql.org/docs/16/functions-net.html).

A captura foi tornada independente da página de código do Windows: UTF-8 explícito no cliente e em `ProcessStartInfo`, um único objeto JSON sem formatação de terminal; tipos e campos validados antes de salvar. 23 contratos offline passaram, incluindo LF/CRLF/BOM/acentos e rejeições de identidade/endereço/porta/caminhos/tipos/HBA/JSON divergentes. Não foi aceita máscara IPv4 arbitrária no validador; a representação foi corrigida na origem SQL.

## 2. Estado do Git

Branch `main`, HEAD `575abea`, preservados. Havia 45 arquivos rastreados já modificados por etapas anteriores e vários não rastreados. Nenhum reset, checkout, commit, push, merge ou deploy. O diff geral mistura rodadas anteriores; a lista desta rodada abaixo identifica seu escopo. Arquivos reais `.env` e `.env.local`, lockfile, schema e migrations não foram editados nesta rodada.

Alterados nesta rodada:

- `lib/auth.ts`: origens Vercel fixas excluídas somente nos processos com `NVHUB_HOMOLOGATION=1`.
- `config/homologacao.example.json`: modo Supabase explícito, mantendo compatibilidade de manifestos anteriores.
- `scripts/homologacao/guard.mjs`: modos/destinos/identidade/isolamento/ambiente/FK e recibos.
- `scripts/homologacao.mjs`: contexto local, ambiente sanitizado e comparação de schema protegida.
- `scripts/test-homolog-guards.mjs`: inclui os novos testes locais.
- `scripts/test-integration.mjs`: ambiente sanitizado e caso de revogação durante operação.
- `scripts/test-http-homologacao.mjs`: ambiente sanitizado.

Criados:

- `config/homologacao-postgres-local.{example.json,env.example,hba.example}`.
- `scripts/inspect-postgresql-local.{ps1,sql}`, `scripts/inspect-postgresql-local-validation.ps1`, `scripts/test-postgresql-local-inspection.ps1`.
- `scripts/homologacao/{bootstrap-postgres-local,grants-postgres-local}.sql` — preparados, não executados.
- `scripts/test-homolog-local-guards.mjs`, `scripts/verify-homolog-isolation.mjs`, `scripts/check-homolog-preparation.mjs`.
- Este relatório, `docs/setup-postgresql-local-homologacao-2026-10-12.md` e `docs/evidencias/regressao-prompt-01-3-2026-10-12.json`.

Gerados/atualizados localmente e ignorados: `.homologacao/compiled`, logs de regressão, auxiliar temporário de smoke com encerramento automático, `.next`, cache TypeScript e Prisma Client. Os padrões anteriores de Git/deploy já excluem os arquivos privados e templates homologacao; não foi necessário alterar os ignores.

## 3. Instância PostgreSQL identificada

| Item | Evidência |
|---|---|
| Serviço | `postgresql-x64-16`, Running, início automático |
| Binários | `C:\Program Files\PostgreSQL\16\bin` |
| Versão cliente | `psql 16.15` |
| Versão servidor | Inventário autenticado confirmou PostgreSQL 16.15 |
| Dados | `C:\Program Files\PostgreSQL\16\data` |
| Identificador físico | `7616508317758416964`, confirmado por pg_controldata e SQL |
| Porta | 5432, vinculada ao postmaster, observado PID 6816 |
| Serviço/launcher | `pg_ctl.exe runservice`, observado PID 4440, pai do postmaster |
| IPv4 autenticado | Usuário confirmou `postgres`/`postgres`, `127.0.0.1:5432` |

PIDs são transitórios. O texto `in production` do `pg_controldata` indica cluster em execução, não classificação de ambiente do negócio. O inventário corrigido confirmou identificador SQL, IPv4/porta, usuário/banco maintenance e caminhos efetivos de dados, configuração e HBA.

## 4. Inventário sanitizado de bancos e roles

**Concluído.** O usuário executou a inspeção somente leitura; o JSON foi validado novamente pelo agente sem conectar ao PostgreSQL. Não foram lidas tabelas de aplicações.

| Banco | Owner | Encoding | Conexões | Tamanho aproximado |
|---|---|---|---|---|
| ecommerce | postgres | UTF8 | Permitidas | 8,96 MiB |
| postgres | postgres | UTF8 | Permitidas | 7,66 MiB |
| template0 | postgres | UTF8 | Desabilitadas | 7,51 MiB |
| template1 | postgres | UTF8 | Permitidas | 7,58 MiB |

**nvhub_homologacao não existe no snapshot.** Nenhum banco existente será reutilizado ou alterado. Ecommerce é um consumidor potencial da instância compartilhada; seu conteúdo não foi lido.

Existem 15 roles: 14 predefinidas pg_*, sem LOGIN, e postgres, única com LOGIN, superuser/CREATEDB/CREATEROLE/REPLICATION/BYPASSRLS. Esses privilégios administrativos não serão transferidos à aplicação. **nvhub_homolog_runtime e nvhub_homolog_migrator não existem.** Nenhum conflito de nomes. Memberships, ACLs completas e hashes não fazem parte desse inventário; não se afirma que futuras roles já estariam isoladas.

Revalidar catálogos e identidade imediatamente antes de qualquer criação autorizada. Autenticação administrativa somente para leitura/bootstrap manual, nunca para runners de testes.

## 5. Autenticação e rede

Inventário SQL confirmou seis regras ordenadas, todas scram-sha-256, sem trust ou erros, no HBA efetivo `C:/Program Files/PostgreSQL/16/data/pg_hba.conf`. Todas vieram desse único arquivo, sem regras adicionais provenientes de includes: local, IPv4 127.0.0.1/32 e IPv6 ::1/128 para conexões normais e replicação. `passwordEncryption=scram-sha-256`. Configuração temporária sem senha ausente no snapshot; hashes não foram consultados. Nenhuma configuração foi alterada pelo agente.

Escuta ampla confirmada: `listen_addresses='*'`, `0.0.0.0:5432` e `[::]:5432`. Perfis Domain/Private/Public habilitados; ação inbound registrada como NotConfigured não prova decisão efetiva. Busca por nome PostgreSQL/5432 não encontrou regras; consulta detalhada por filtro retornou **Acesso negado**, mesmo após aprovação da leitura fora do sandbox. Foi uma restrição do Windows, não rejeição da revisão automática de autorização. Não se conclui ausência de exposição remota.

HBA inventariado permite autenticação TCP somente de loopback; uma conexão com origem externa não encontra regra permissiva. Isso não prova que a porta esteja inacessível pela rede. `ssl=off`, confirmado no SQL: SCRAM autentica, mas não cifra toda a sessão. Transporte sem TLS só é proposto para loopback explicitamente aprovado. Recomendada avaliação futura de escuta somente local e firewall com privilégios administrativos, após confirmar consumidores existentes, incluindo ecommerce, e obter autorização específica. Não houve alteração de firewall/rede/HBA, parada ou reinício do serviço.

## 6. Arquitetura local

Aplicação local → Prisma/Better Auth → runtime exclusivo → banco `nvhub_homologacao` no IPv4 local. Prisma Migrate usa role/URL separada. Produção Vercel/Supabase e Railway não foram acessados. Manifesto distingue `postgres-local` de `supabase-isolated`; o modo legado continua aceito como Supabase.

Roles novas herdam CONNECT de PUBLIC em outros bancos. Para não alterar ACLs de bancos existentes, preparada proposta HBA restrita às duas novas roles, antes das regras genéricas. Sua aplicação exige autorização própria. Sem isso, o guard local recusa isolamento, mesmo que o banco tenha o nome correto. Alternativa futura: avaliar outra instância dedicada sob nova autorização.

## 7. Guards adaptados

Configuração privada e aprovação de até quatro horas; operações explícitas; responsável; UUID de aprovação e namespace sintético; digest das nove migrations. URLs devem ser distintas, roles dedicadas, `127.0.0.1:5432/nvhub_homologacao`, schema public, limite de conexão 1 e sem pgbouncer. `localhost`, IPv6, IP de LAN, outro banco/porta, role administrativa, opções extras/duplicadas e endpoints produtivos conhecidos/inventariados são bloqueados.

Preflight de ambas as conexões em transações READ ONLY: papel real, ausência de privilégios globais/memberships, runtime sem CREATE, marcador protegido, UUID/banco/instância, histórico/checksums/grants. No modo local exige identidade física ao vivo via função administrativa restrita, quatro primeiras regras HBA de isolamento, controle protegido e privilégio de banco limitado. Estado completo exige também a FK validada `audit_log.userId → user.id`, ON DELETE CASCADE.

91 testes **puros** passaram: 52 Supabase + 39 locais. Testam rejeições em memória, sem driver nem conexão. Não aprovam a implementação SQL administrativa nem o Gate 2A. Recibos consomem aprovação antes da escrita e incluem modo/identidade/namespace; não há recibos reais emitidos nesta rodada.

## 8. Configuração privada proposta

Templates inválidos por padrão, flags falsas, escopo vazio. Nenhum manifesto autorizado ou credencial local foi preenchido pelo agente. Guard não imprime valores. Arquivos `.env` existentes são inventariados somente em memória para denylist/nomes de chaves; filhos recebem allowlist do sistema e variáveis homologadas. Demais chaves são neutralizadas antes do carregamento automático de `.env` pelo Next/Prisma.

Teste real do loader Next em processo filho confirmou neutralização de 11 chaves existentes, sem conectar a banco. Segredo Auth exclusivo, origem local e modo database. Hosts Vercel fixos ficam fora de trustedOrigins somente na homologação. Cookie/login/sessão reais ainda dependem de autorização e banco preparado.

## 9. Bootstrap preparado

SQL interativo futuro confere destino/identidade/versão/HBA e recusa nomes existentes **antes da primeira escrita**. Cria roles NOLOGIN limitadas, banco novo pertencente ao administrador, schema de controle, marcador vinculado à instância e função de leitura administrativa protegida. Não usa credencial postgres nos testes nem concede roles globais de leitura. Somente após isolamento confirmado pede passwords ocultos e habilita LOGIN.

Grants de runtime em arquivo separado, posteriores às nove migrations, restritos às 13 tabelas; histórico fica inacessível. Banco/roles preexistentes não são reutilizados. Interrupção pode deixar bootstrap parcial: requer inspeção e recuperação aprovada, sem rerun cego ou limpeza destrutiva. SQL revisado estaticamente, **não executado nem certificado por PostgreSQL real**.

## 10. Migrations revisadas

Nove migrations preservadas; digest `932b0aa7fa56a78166943f5be347833bc0c86f2ef774f2b266438b2caf9496f4`. A nona contém somente `ALTER TABLE "audit_log" ALTER COLUMN "userId" DROP NOT NULL;`. FK anterior permanece; nenhum arquivo de migration/schema mudou nesta rodada.

Fluxo futuro: preflight → autorização migrate → migrate deploy → nove entradas/checksums/constraints → grants → atualização de estado → inspeção completa → `node scripts/homologacao.mjs diff`. A comparação usa catálogo e datamodel, sem shadow database ou URLs em argumentos. Ausência de drift/histórico real não foi comprovada; banco existente exigirá investigação/autorização específicas.

## 11. Suites preparadas

Reutilizados provisionamento sintético e runners 01.2. Integração passa a 21 grupos; HTTP mantém 10. Dois pools independentes comprovam PIDs distintos em consultas sobrepostas quando executados. Abrangência: tenants/roles/flags/suspensão, CRUD/auditoria, quota final concorrente, primeira senha simultânea, sessão revogada durante operação, decisões públicas opostas, repetição, token renovado e rollback real por trigger de falha sintética.

Novo caso coordena a action após SELECT real do usuário, retém apenas a entrega do resultado, revoga a sessão em transação no segundo pool, libera a action e exige senha/flag/auditoria preservadas. É instrumentação de agendamento no harness, sem fixtures de dados/auth/hash. Validação sintática passou; execução e resultado continuam pendentes. HTTP autenticado e E2E visual não foram executados.

## 12. Regressão executada

Evidência estruturada: `docs/evidencias/regressao-prompt-01-3-2026-10-12.json`; logs privados em `.homologacao/regression`. Processo com conexões sintéticas indisponíveis na porta **1**, nunca 5432. Nenhuma chamada a bootstrap/migrate/provision/testes mutáveis.

- TypeScript, lint, planner, 59 fixtures, 91 guards, Prisma validate e harness estático (21 módulos) aprovados.
- 17 scripts JavaScript verificados com `node --check`, sem executá-los para conferir sintaxe.
- Isolamento do loader Next aprovado, 11 chaves neutralizadas; inventário/nona migration conferidos.
- Prisma generate encontrou EPERM de filesystem no sandbox; repetição autorizada fora do sandbox passou. Build Next passou com URLs e segredo sintéticos.
- Smoke confirmou `/login` 200 e `/proposta/p1` 404. A busca inicial de aria-label no HTML SSR era inadequada porque o login mostra spinner até hidratar; o check foi corrigido para separar HTTP, código acessível e DOM hidratado.
- Nome acessível `Mostrar senha`/`Ocultar senha` e aria-pressed preservados no código. Evidência de árvore acessível da rodada 01.2 continua disponível e o botão não foi modificado. Tentativa de revalidar DOM pelo navegador nesta rodada recebeu conexão recusada ao loopback; não registrar nova aprovação visual.
- 23 contratos de JSON/validação PowerShell aprovados no PowerShell 7; parser dos três arquivos aprovado. Execução no Windows PowerShell 5.1 foi bloqueada pelo AuthorizationManager local; compatibilidade real nessa versão não foi alegada nem política de execução alterada.
- `git diff --check` aprovado; avisos de conversão LF/CRLF não são erros de whitespace. Mocks operacionais não foram reintroduzidos; mudanças funcionais desta rodada limitadas às origens Auth durante homologação.

## 13. Pendências e riscos

Identidade SQL/HBA/inventário confirmados no snapshot. Firewall efetivo permanece não conclusivo; escuta ampla e SSL desabilitado preservados. Banco exclusivo e duas roles não existem; marcador/grants não foram criados. Função administrativa/HBA/bootstrap precisam de validação futura autorizada. Não conceder privilégios globais ou CONNECT explícito nos bancos existentes às novas roles; prefixo HBA proposto bloqueará acesso herdado via PUBLIC. Testes reais podem revelar defeitos; não tratar suites preparadas como aprovadas. Manter credenciais privadas com ACLs adequadas e namespace próprio por suíte.

Alertas npm da rodada 01.2 (8 altos completos, 3 sem dev, nenhum crítico) permanecem pendência de referência, sem nova auditoria nesta rodada e sem alterações de dependências. Supabase/Data API/RLS/pooler/SSL/Vercel/backup atual/recuperação/rollout continuam fora da certificação local. Não há promessa de entrega “100%” com base em fixtures/build.

## 14. Gates

Gate 1 confirma preparação e regressão sem banco; não equivale a integração. Gate 2A bloqueia criação/isolamento/conexões ainda não autorizados. Gate 2B bloqueia execução real. Gate 3 depende também de infraestrutura/backup/dependências/rollout de produção.

## 15. Próxima autorização necessária

Inventário concluído e nomes disponíveis. A próxima autorização deve abranger criar `nvhub_homologacao`, duas roles limitadas, marcador/função administrativa e passwords locais interativas na instância **7616508317758416964**, sem migrations/seeds/restore/deploy. Autorização específica para prefixo HBA limitado às novas roles é necessária para impedir CONNECT aos outros bancos. Não aplicar alteração genérica de rede/firewall, nem mudar bancos existentes. Revalidar identidade e ausência dos nomes imediatamente antes da primeira escrita.

Plano: aprovar/revisar o prefixo `config/homologacao-postgres-local.hba.example` antes das regras atuais; abrir psql interativo maintenance como postgres; definir UUID v4 exclusiva e confirmação de bootstrap; executar somente `scripts/homologacao/bootstrap-postgres-local.sql`; preencher configuração privada e conferir as duas conexões em READ ONLY. Comandos no guia, passos 5–9. Nada foi executado. Sem aprovação HBA, não habilitar acesso das novas roles; avaliar instância dedicada sob nova autorização.

Depois, autorizações próprias de migrations/grants, provisionamento, integration/fault-injection e HTTP, com responsável/namespace/prazo/escopos. **O agente encerra esta rodada antes de qualquer escrita no PostgreSQL.**

| Gate | Resultado | Evidência | Próxima ação |
|---|---|---|---|
| Gate 1 | APROVADO para preparação sem banco | Regressão anterior preservada; 23 contratos JSON; inventário autenticado validado | Autorizar bootstrap restrito; homologação real separada |
| Gate 2A | BLOQUEADO aguardando autorização de bootstrap | Identidade física/SQL, IPv4/SCRAM e nomes disponíveis confirmados | Autorizações específicas, banco/roles/marker/HBA e preflight real; grants de runtime após migrations |
| Gate 2B | BLOQUEADO | 21 grupos PostgreSQL e 10 HTTP preparados; nenhuma suite mutável executada | Migrations, schema/grants, massa, concorrência/auditoria/rollback e HTTP reais |
| Gate 3 | BLOQUEADO | Produção preservada; homologação local não certifica Supabase/Vercel | Gate 2B, backup/recuperação, Data API/RLS/grants, ambientes Vercel, dependências e rollout/deploy autorizados |
