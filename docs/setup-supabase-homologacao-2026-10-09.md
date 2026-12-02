# NV Hub — instalação da homologação Supabase

Referência: 09/10/2026. **Procedimento preparado; projeto separado ainda não criado ou autorizado.** Nenhuma etapa externa abaixo foi executada. O responsável deve aprovar cada escopo antes de realizá-lo. Não copiar credenciais para chats, tickets, comandos visíveis ou este documento.

Runtime local verificado: Node.js 24.14.0. Os scripts usam `node:util.parseEnv` e requerem Node 20.12+; usar a versão local verificada e compatível com Next/Prisma para reproduzir os checks.

## 1. Arquitetura e identificação

| Ambiente | Banco | Aplicação | Dados e credenciais |
|---|---|---|---|
| Produção | Supabase atual, ref `jtbithltxaqfnhjadsjt` | Vercel Production | Reais, exclusivos; destino proibido para os scripts desta rodada |
| Legado local | Railway histórica | `.env` e `.env.local` atuais | Não autoriza testes; tratar como produção |
| Homologação proposta | **Novo projeto Supabase independente** | Local e, posteriormente, Preview dedicado | Somente sintéticos, duas roles e segredo Better Auth próprios |
| Recuperação proposta | Outro projeto novo, vazio e descartável | Sem aplicação pública | Restore exige autorização separada; não usar o banco de homologação já preenchido |

O nome “staging”, `NODE_ENV=test`, outro schema ou uma URL diferente não comprovam isolamento. O dossiê de identificação deve conter: organização Supabase proprietária, nome e **project ref** do novo projeto, região, responsável, UUID do marcador, hosts/portas/banco/roles sem senhas, data da conferência no painel e aprovação. Compare ref e destino com produção e Railway. Poolers podem compartilhar host entre projetos: conferir também o ref presente no usuário da conexão.

Não é necessário enviar senhas ou URLs completas ao agente. O responsável registra identificadores não secretos no manifesto local e guarda os quatro valores secretos no arquivo privado.

## 2. Criação manual do projeto — depende de aprovação

1. No painel Supabase, selecione a organização correta e **New project**. Escolha um nome inequívoco, por exemplo `nvhub-homologacao`. Não restaurar/clonar produção nesta etapa.
2. Escolha uma região próxima da aplicação. `vercel.json` solicita `gru1`; conferir a opção São Paulo no painel e registrar a região efetivamente escolhida, disponibilidade, plano e orçamento. Não presumir que o plano oferece backups/PITR.
3. Gere senha administrativa exclusiva em gerenciador de senhas. Não reutilize a de produção. Restrinja membros administrativos e acesso de rede conforme os recursos disponíveis.
4. Espere o banco estar pronto e registre o ref da seção de configurações gerais e da página do projeto. Confirme visualmente que **não é** o projeto produtivo.
5. Abra **Connect** nesse projeto e obtenha os hosts exatos de transaction pooler e direct/session pooler. Não deduza o host regional pelo ref.
6. Desative a Data API no **novo projeto**, após confirmar que não haverá consumidor PostgREST/Supabase Auth. O guia oficial recomenda isso para aplicações que usam somente Prisma. [Supabase: Prisma](https://supabase.com/docs/guides/database/prisma).

Não aplicar essa configuração ao projeto de produção nesta rodada.

## 3. Bootstrap administrativo restrito ao projeto novo

Após aprovação explícita de criação das roles e do marcador, conecte-se **somente ao projeto novo confirmado** como administrador. Os trechos abaixo são um roteiro manual; não há comando automático de bootstrap. Preencha os dois placeholders e revise o destino antes de qualquer execução.

```sql
CREATE ROLE nvhub_homolog_runtime LOGIN NOSUPERUSER NOCREATEDB
  NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE nvhub_homolog_migrator LOGIN NOSUPERUSER NOCREATEDB
  NOCREATEROLE NOINHERIT NOBYPASSRLS;

-- Revisar grants existentes antes desta revogação, apenas no projeto novo.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO nvhub_homolog_runtime, nvhub_homolog_migrator;
GRANT CREATE ON SCHEMA public TO nvhub_homolog_migrator;

CREATE SCHEMA nvhub_homologacao_control;
REVOKE ALL ON SCHEMA nvhub_homologacao_control FROM PUBLIC, anon, authenticated;
CREATE TABLE nvhub_homologacao_control.identity (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  identity uuid NOT NULL UNIQUE,
  project_ref text NOT NULL CHECK (project_ref ~ '^[a-z0-9]{20}$'
    AND project_ref <> 'jtbithltxaqfnhjadsjt'),
  environment text NOT NULL CHECK (environment = 'homologacao')
);
INSERT INTO nvhub_homologacao_control.identity(identity, project_ref, environment)
VALUES ('PREENCHER_UUID_NOVO', 'PREENCHER_REF_SEPARADO', 'homologacao');
REVOKE ALL ON nvhub_homologacao_control.identity FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA nvhub_homologacao_control
  TO nvhub_homolog_runtime, nvhub_homolog_migrator;
GRANT SELECT ON nvhub_homologacao_control.identity
  TO nvhub_homolog_runtime, nvhub_homolog_migrator;
```

O marcador permanece pertencente ao administrador. Não conceder CREATE no schema de controle nem INSERT/UPDATE/DELETE/TRUNCATE/TRIGGER na tabela de identidade às roles de execução. Não torná-las membros de outras roles; não conceder `postgres`, `service_role`, privilégios administrativos ou `BYPASSRLS`. O migrator tem CREATE em `public`, não CREATEDB; `migrate deploy` não precisa de shadow database.

Defina as duas senhas em canal privado, por exemplo `\password nvhub_homolog_runtime` e `\password nvhub_homolog_migrator` no psql. Não incluí-las em SQL salvo, histórico de shell ou parâmetros de linha de comando. No Windows, restrinja também as ACLs dos arquivos privados: `mode: 0600` do Node não substitui ACLs.

O marcador é uma segunda confirmação operacional do destino; não é prova criptográfica nem substitui a conferência humana do painel e a separação de projetos.

## 4. Conexões e Prisma 6

O projeto instalado usa **Prisma CLI/Client 6.19.3**, `prisma-client-js`, `url` e `directUrl` no `schema.prisma`. Não copiar a configuração de versões novas do tutorial oficial nem introduzir `prisma.config.ts`/adapter de outra versão nesta etapa.

| Conexão | URL privada esperada | Uso |
|---|---|---|
| Runtime | Transaction pooler do projeto, porta 6543; usuário `nvhub_homolog_runtime.REF` | Prisma em ambiente serverless/local de homologação |
| Migration | `db.REF.supabase.co:5432`, usuário `nvhub_homolog_migrator`; ou session pooler `:5432`, usuário `nvhub_homolog_migrator.REF` | DDL e histórico, sem transaction pooler |

O direct depende da conectividade IPv6/IPv4 disponível; session pooler é a alternativa documentada. [Supabase: conexões Prisma](https://supabase.com/docs/guides/database/prisma).

Exigir `sslmode=require` no mínimo, preferindo verificação de certificado quando a infraestrutura suportar. O guard aceita `require`, `verify-ca` e `verify-full`. Runtime exige `pgbouncer=true&connection_limit=1&schema=public`; migrator exige `schema=public`, porta 5432 e não aceita `pgbouncer`. Codificar caracteres reservados da senha na URL. Não reduzir SSL para resolver erros de conexão.

As roles recebem acesso por tabela. O runtime não deve ser dono das tabelas, criar schema, truncar nem ler/escrever `_prisma_migrations`. O arquivo de inspeção contém metadados de TLS backend, que **não certificam sozinho** o trecho cliente → pooler.

## 5. Arquivos privados, precedência e autorização

Copiar localmente, sem preencher segredos no repositório:

```powershell
New-Item -ItemType Directory -Force .homologacao
Copy-Item config/homologacao.example.json .homologacao/authorization.local.json
Copy-Item config/homologacao.env.example .env.homologacao.local
npm.cmd run homolog:inventory
```

Os arquivos de destino são ignorados pelo Git e excluídos do upload Vercel. Não foram criados/preenchidos nesta rodada. Revise ACLs e edite-os em ambiente privado. Templates não autorizam execução.

Preencher o manifesto com: `version=1`, `environment=homologacao`, ref separado com 20 caracteres, UUID do marcador, confirmação de isolamento/Data API pelo responsável, endpoints/roles exatos, `schemaState`, `migrationDigest` da revisão atual e `appOrigin=http://127.0.0.1:3002` (ou outra porta local livre acima de 1023). `existingSchemaReviewed=true` só após revisão de schema existente.

`authorization` precisa de UUID de aprovação, UUID `runId` para o namespace sintético, nome do aprovador, `approvedAt`, `expiresAt` e operações expressamente permitidas. Usar timestamps ISO com timezone; validade máxima de **quatro horas**. Começar com `operations: ["inspect"]`. Migrations, provisionamento, testes e fault injection precisam de novos escopos explicitamente aprovados; não preencher tudo por conveniência.

No `.env.homologacao.local`: `HOMOLOG_DATABASE_URL`, `HOMOLOG_DIRECT_URL`, `HOMOLOG_AUTH_SECRET` exclusivo com 32+ caracteres e `HOMOLOG_TEST_PASSWORD` sintética com 12–64 caracteres. Senhas de teste não pertencem a pessoas reais. O guard não usa automaticamente `SUPABASE_*` nem `DATABASE_URL` já existente para escolher o destino.

Precedência:

| Ferramenta | Ordem/efeito |
|---|---|
| Next | `process.env`, `.env.$NODE_ENV.local`, `.env.local` (exceto test), `.env.$NODE_ENV`, `.env`; conferir a documentação instalada em `node_modules/next/dist/docs` |
| Prisma CLI 6 | Ambiente do processo e `.env`; não carrega `.env.local` como o Next |
| Guard desta rodada | Arquivo privado dedicado; apenas as quatro variáveis `HOMOLOG_*` do processo podem sobrescrevê-lo; inventaria `.env*` de produção somente para negar destinos/segredos |
| Processos filhos protegidos | Exportam as conexões aprovadas como `DATABASE_URL`/`DIRECT_URL` e sobrescrevem Auth/origem/modo; neutralizam auxiliares Supabase e seed destrutivo |
| Vercel | Valores definidos no escopo Production/Preview/Development do deployment; não inferir seus valores a partir do checkout local |

Se o shell já tiver `DATABASE_URL`/`DIRECT_URL` diferentes das conexões aprovadas, o guard recusa. Um `BETTER_AUTH_SECRET` ambiente igual ao segredo proposto também é recusado como reutilização: configurar somente as quatro `HOMOLOG_*` no fluxo dedicado. Corrigir o shell explicitamente em vez de depender de fallback. Não rodar scripts históricos de seed, comparação ou latência para “testar” a nova configuração.

## 6. Proteções e comandos

```powershell
# Sem conexão e sem escrita em banco:
npm.cmd run homolog:inventory
npm.cmd run test:homolog-guards
npm.cmd run test:integration -- --list
npm.cmd run test:integration -- --validate
npm.cmd run test:http -- --list

# Após identificação e autorização de leitura; check apenas valida configuração:
npm.cmd run homolog:check -- inspect
npm.cmd run homolog:inspect
```

Antes de conectar: negar Railway, ref produtivo conhecido, projetos/destinos encontrados nos arquivos atuais, segredo Auth reutilizado, protocolo/host/banco/usuário/porta/SSL divergentes, parâmetros não permitidos ou duplicados, aprovação expirada e digest diferente. Antes de escrever: conferir **as duas conexões em transações READ ONLY**, roles reais, ausência de memberships privilegiáveis, marcador imutável, histórico e privilégios. Erros mostram códigos fixos; URLs/tokens/senhas não são publicados.

Cada operação de escrita consome um recibo exclusivo em `.homologacao/receipts/ID-OPERACAO.json` **antes de iniciar**. Falha posterior também consome a aprovação; corrigir a causa e obter novo ID/escopo. Não apagar recibos para repetir silenciosamente. `inspect` é somente leitura e não consome recibo. `check` não confirma conectividade, permissões reais ou isolamento.

Essas barreiras reduzem acidentes nos entrypoints preparados. Não são uma sandbox contra quem pode editar código, usar credenciais diretamente ou chamar ferramentas históricas; a separação de projeto, de credenciais e os privilégios continuam essenciais.

## 7. Migrations: vazio e existente

**Vazio:** o guard exige nenhuma tabela em `public`; schemas internos Supabase e o marcador em schema próprio podem existir. Revisar as nove migrations, obter aprovação específica `migrate`, depois executar:

```powershell
npm.cmd run homolog:check -- migrate
npm.cmd run homolog:migrate
```

O comando usa `prisma migrate deploy`, nunca `db push`, `migrate dev`, `reset` ou restore. Na finalização confirma nove entradas concluídas e `audit_log.userId` nullable. Se falhar parcialmente, interromper e analisar histórico; não usar `migrate resolve` sem revisão/autorização própria.

**Existente:** primeiro identificar o destino e autorizar leitura. O guard aceita histórico das oito migrations originais, ou das nove, em ordem, com checksums compatíveis (incluindo variação LF/CRLF reconhecida pelo Prisma), sem migration incompleta/rolled back. Histórico ausente, desconhecido ou divergente bloqueia. Execute a inspeção de catálogo por conexão privada autorizada usando `scripts/inspect-db-readonly.sql`; revisar colunas, constraints, FKs, índices, políticas, owners, triggers e relações entre tenants. Comparar com o SQL gerado offline do schema atual e, se necessário, usar `prisma migrate diff` somente leitura com conexão privada revisada. O guard **não é um detector completo de drift**. Só então marcar `existingSchemaReviewed=true`, emitir aprovação `migrate` e aplicar pendências. Se os objetos não pertencerem ao migrator, analisar a transferência de ownership separadamente.

Depois das migrations, conectado como migrator proprietário dos objetos, conceder DML **somente às 13 tabelas da aplicação**:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public."user", public."session", public."account", public."verification",
  public."organization", public."member", public."invitation",
  public."organization_feature", public."audit_log", public."client",
  public."task", public."task_note", public."publication"
TO nvhub_homolog_runtime;
```

Não usar `GRANT ALL ON ALL TABLES` nem default privileges indiscriminados: isso pode conceder escrita em `_prisma_migrations`. Revisar grants API e RLS antes de liberar aplicação. Atualizar o manifesto para `schemaState=existing`, revisar novamente os privilégios e obter nova aprovação para as etapas seguintes.

A nona migration contém somente `ALTER TABLE "audit_log" ALTER COLUMN "userId" DROP NOT NULL`. Não apaga linhas nem muda FKs. O rollback da aplicação não deve recriar NOT NULL após logs externos nulos: preservar o schema compatível ou planejar tratamento de dados expressamente aprovado.

## 8. Massa e suites reais

Provisionamento autorizado: `npm.cmd run homolog:provision`. Escopo `provision` exige preflight completo. Produz namespace `hml_RUNID_*`, cinco organizações (A, B, suspensa, flags desabilitadas, quota Starter), nove usuários sintéticos, roles owner/admin/member/viewer, operador, outsider e conta temporária, clientes A/B, quota com duas vagas ocupadas e um arquivado, tarefas/notas e publicações pendentes. E-mails terminam em `example.invalid`; imagens apontam ao asset local. Tokens aleatórios controlados e senhas não são impressos.

Upserts tornam a **massa base** repetível por `runId`. Reprovisionar restaura senha/flags e renova tokens desse namespace; isso não limpa ações extras realizadas pelos testes. Não há truncate nem limpeza global. Para repetir a suíte, usar novo `runId` e nova autorização; o runner rejeita namespace com auditorias prévias. Não executar contra dados reais.

| Camada | Execução | Limite da evidência |
|---|---|---|
| Unitária/fixtures | `test:security` (59 cenários), planner, `test:homolog-guards` | Não prova PostgreSQL, locks ou sessão HTTP real |
| PostgreSQL | `npm.cmd run test:integration` | 20 grupos com Prisma/Better Auth reais; único adaptador é `headers()` fora do Next via AsyncLocalStorage; não testa transporte RSC/Server Action |
| HTTP autenticado | `npm.cmd run test:http` | 10 grupos, build no ambiente aprovado e servidor filho próprio local; não testa interação visual completa |
| E2E de interface | Roteiro manual abaixo | Ainda não executado com conta real; não confundir com smoke do login público |

Integração exige escopos **`integration` e `fault-injection`**, inclui provisionamento sintético do run, sessões reais via handler do aplicativo, troca inicial concorrente/reset/revogação, seleção de organização, CRUD/planner/arquivo/restauração, matriz viewer e A/B, flags/suspensão/operador, quota e aprovação pública concorrentes. Dois módulos independentes usam dois pools Prisma; o teste exige PIDs PostgreSQL distintos durante consultas sobrepostas. Não substitui Prisma/auth/hash/transações por fixtures. Não compartilha o mock de `test-security`. O login respeita respostas 429 reais do Better Auth, aguardando o prazo retornado com limite de tentativas; não desabilita o rate limiter.

Fault injection: cria função/trigger com nome derivado do run, apenas para auditoria externa de **uma publicação sintética**, provoca erro real e verifica rollback; remove os objetos em `finally`. Precisa de DDL próprio autorizado. Se houver interrupção abrupta, revisar os triggers `hml_fail_*` na inspeção e autorizar limpeza específica antes de prosseguir. Não excluir triggers genéricos nem usar DROP CASCADE.

HTTP exige escopo `http`, inclui provisionamento e build local, recusa porta ocupada e utiliza apenas o filho que iniciou com conexões aprovadas. Não apontar o runner a servidor existente ou domínio remoto. A emissão de cookies fica em memória. Os logs dos filhos e erros de bibliotecas são suprimidos para evitar vazamento. Uma falha exige diagnóstico privado e nova aprovação, nunca publicar stack/driver URL.

E2E futuro, em namespace próprio: login owner/admin/member/viewer; teclado e alternância de senha; primeiro acesso e logout; trocar A/B; tentar IDs B; viewer sem sucesso em mutações; cliente/tarefa/nota/planner com datas e drag/drop; publicação e link público em sessão anônima; renovar/arquivar/restaurar; flags/suspensão; operador com marca de simulação. Verificar desktop e celular, reload/persistência, mensagens de erro e acessibilidade. Guardar evidências sanitizadas por caso. Usar somente contas sintéticas. Esses resultados, HTTP e PostgreSQL precisam constar separadamente no Gate 2.

## 9. Data API e exposição

Inventário estático: o aplicativo usa Better Auth + Prisma; não foi encontrado consumidor da Data API/Supabase Auth. Isso não comprova a configuração atual do painel. Checklist de revisão autorizada:

- Conferir Data API habilitada/desabilitada e lista de schemas expostos, inclusive `public` e schema do marcador.
- Revisar grants efetivos de `PUBLIC`, `anon`, `authenticated` e `service_role`, inclusive default privileges e funções acessíveis.
- Tabelas Better Auth (`user`, `session`, `account`, `verification`, membros/convites) não podem expor hashes, tokens ou sessões por API pública.
- Nas tabelas de negócio, avaliar RLS/policies e acesso fora das Server Actions. `organizationId` no registro não constitui política RLS.
- JWT Supabase Auth e cookie Better Auth têm modelos diferentes; não presumir que policies com `auth.uid()` protegem corretamente esse aplicativo.
- Validar API anônima/authenticated por teste negativo explicitamente autorizado, sem registrar dados pessoais.
- Na homologação proposta, desativar a Data API e confirmar no manifesto. Se surgir consumidor que exija API, interromper e revisar arquitetura/policies/guard antes de habilitar.
- Em produção, análise de impacto, autorização e teste precedem qualquer alteração de grants/RLS/exposição.

## 10. Vercel: inventário e configuração manual futura

No painel do projeto correto, revisar Settings → Environment Variables por escopo e por branch, sem copiar os valores para relatórios. **Não houve inspeção autenticada nem alteração remota nesta rodada.** [Vercel: variáveis de ambiente](https://vercel.com/docs/environment-variables).

| Variável consumida | Production | Preview de homologação |
|---|---|---|
| `DATABASE_URL` | Runtime da produção confirmado no painel | Runtime exclusivo do novo projeto |
| `DIRECT_URL` | Destino de migrations produtivo, sob aprovação | Direct/session exclusivo do novo projeto; CLI/build Prisma 6 |
| `BETTER_AUTH_SECRET` | Segredo exclusivo produtivo | Outro segredo; nunca copiar o produtivo |
| `BETTER_AUTH_URL` | Origem HTTPS produtiva exata | Origem HTTPS estável do Preview de homologação |
| `NEXT_PUBLIC_APP_URL` | Mesma origem pública pretendida | Origem do Preview; sem senhas ou ref de conexão |
| `NEXT_PUBLIC_DATA_MODE` | `database` ou ausente | `database` ou ausente; sandbox é recusado em Vercel |
| `PERF_LOGGING` | `0` normalmente | `0`; `1` temporário só para diagnóstico autorizado |
| `NODE_ENV`, `VERCEL` | Gerenciadas pela plataforma | Gerenciadas pela plataforma; não comprovam isolamento |

`SUPABASE_DATABASE_URL`/`SUPABASE_DIRECT_URL` são auxiliares históricas, não consumidas pelo schema/runtime atual; não usá-las como fallback de Preview. `ALLOW_DESTRUCTIVE_SEED` e `SEED_*` não pertencem ao deployment. Nenhuma chave Supabase pública/service role é necessária ao fluxo atual. Não colocar segredos em `NEXT_PUBLIC_*`.

Better Auth considera as origens de `BETTER_AUTH_URL`/`NEXT_PUBLIC_APP_URL` e ainda contém dois hosts Vercel fixos. Para Preview, usar origem exata revisada ou domínio estável dedicado; avaliar remoção dos hosts históricos em mudança própria, sem wildcard global `*.vercel.app`. O auth-client usa origem relativa. Testar Origin/Host, CSRF, cookies, login/logout e redirecionamento em HTTPS antes de aprovar Preview. O guard local deliberadamente recusa origens remotas; publicar Preview exige autorização separada.

Após uma mudança futura de variáveis, um novo deployment precisa incorporá-las; isso não foi realizado. O build atual só gera Prisma Client, não aplica migrations automaticamente. Manter execução de migrations em etapa protegida específica, nunca em todo Preview.

## 11. Backup, recuperação e rollout

No projeto produtivo correto, o responsável deve conferir **Database → Backups**, último sucesso, retenção efetiva, plano, falhas e ponto recuperável. Conferir PITR habilitado, janela e timestamps disponíveis; não deduzir contratação pela existência de uma opção no painel. Backups de banco não incluem os objetos do Storage; senhas de roles customizadas precisam de tratamento próprio na recuperação. [Supabase: backups](https://supabase.com/docs/guides/platform/backups).

Roteiro ainda não executado:

1. Aprovar leitura/exportação do backup atual, responsável, destino seguro e manuseio de dados reais; registrar hora, tamanho, checksum e mecanismo. Os dumps de setembro são históricos e não comprovam recuperação atual.
2. Exportar por canal privado suportado para arquivo fora do Git/upload Vercel, criptografado e com acesso/retencão definidos. Não registrar senha de conexão nem incluir dados reais no relatório.
3. Inventariar separadamente Storage (objetos, buckets/policies), secrets, variáveis Vercel, rede, roles/grants, extensões, serviços e integrações; definir como recuperá-los sem reutilizar acidentalmente a configuração produtiva.
4. Identificar **outro projeto novo e vazio**, sem consumidores, verificar ref/host/banco/owner e independência. Obter autorização de restore apontando origem, backup e destino exatos. Não usar botão de restauração do próprio projeto produtivo para esse ensaio; nenhum comando de restore foi automatizado aqui.
5. Começar cronômetro e restaurar somente no destino confirmado. Impedir envio de e-mails/webhooks/integrações reais. Se o backup copiar o marcador antigo, o guard deve bloquear: revisar e cadastrar nova identidade mediante aprovação, nunca mascarar divergência.
6. Validar schema/histórico/checksums, contagens esperadas, FKs, índices, constraints, duplicados/orfãos, relações A/B, nulabilidade da auditoria, roles/grants/RLS e leitura funcional por pessoas autorizadas. Registrar apenas agregados; não usar a massa de integração para alterar dados reais restaurados.
7. Medir RTO da autorização até a aplicação recuperada validada e RPO entre último ponto recuperável e o incidente simulado. Definir metas com o responsável; não declarar RPO/RTO sem medição.
8. Aprovar destino/retencão/limpeza posteriormente. Antes de rollout produtivo: Gate 2, backup atual e restore comprovados, rollback de aplicação compatível com `userId=null`, dependências residuais avaliadas, Data API e Vercel conferidos, janela e responsáveis aprovados.

## 12. Próxima ação autorizável

Solicitar autorização **somente para criar/identificar o projeto independente e preparar roles/marcador**, com responsável e escopo claros. Depois, autorizar a inspeção READ ONLY. Apenas com essa evidência aprovar migrations, grants DML e uma execução sintética específica. Restore e rollout permanecem escopos separados. Planejar Leads/CRM/Propostas/Contratos pode prosseguir em paralelo; disponibilizar funcionalidades ou publicar depende dos gates correspondentes.
