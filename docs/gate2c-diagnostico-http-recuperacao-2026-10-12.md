# Gate 2C — diagnóstico HTTP e recuperação preparada

Escopo desta rodada: alterações de observabilidade e preparação de inspeção; testes exclusivamente estáticos e em memória. Nenhuma conexão PostgreSQL, request HTTP, criação de fixture, build, servidor, cleanup, migration, grant ou alteração na aplicação foi executada.

## Resultado e limites da investigação

Run interrompido: `e3ab7f72-05f3-4389-bbf8-618b7d7af9a7`. Aprovação consumida: `f011d8cc-466c-4479-bcca-8d4a8b45fbf5`.

A falha comprovada de observabilidade tinha dois pontos: o catch de cada grupo descartava a exceção; o launcher PowerShell verificava o exit code antes de apresentar o stdout capturado. Não existe evidência histórica suficiente para recuperar o grupo, a última aprovação de grupo, o status HTTP ou a assertion daquele run. A correção não reconstrói informação que não foi gravada.

O recibo existente continua `consumed-before-write`; não há recibo `execution-verified` nem diagnóstico HTTP daquele ApprovalId. O claim exclusivo continua apontando para o run interrompido. Há nove recibos locais, sem novos recibos nesta rodada. Os hashes foram conferidos antes e depois:

| Arquivo privado | SHA-256 |
| --- | --- |
| `.homologacao/gate2c-active-run.json` | `b9c48505ffb7c9d6829d4bc78ff2bc68c1e3ebba4449292c7f492aedcc7cf81d` |
| `.homologacao/receipts/f011d8cc-466c-4479-bcca-8d4a8b45fbf5-http.json` | `5504b7391fbb3e566b6b38d73f31bd4bd5cdc83c82d1037663ba824c0a73924d` |

O erro informado é lançado dentro do loop dos grupos, após provisionamento, build e inicialização do servidor. Isso indica que o provisionamento chegou a ser concluído, mas não estabelece as contagens atuais. Não foi feita nova inspeção do processo do servidor nesta rodada. Encerramento normal e integridade posterior precisam de evidência própria; ausência de erro ou de listener não substitui postflight.

## Arquivos desta rodada

| Arquivo | Mudança |
| --- | --- |
| `scripts/test-http-homologacao.mjs` | Contexto de grupo/etapa/status, assertions instrumentadas, diagnóstico antes da propagação, retry exclusivamente no login 429. |
| `scripts/homologacao/http-diagnostics.mjs` | Catálogo dos 11 grupos, protocolo fechado, parser, classificação sem mensagens brutas, collector limitado e espera 429. |
| `scripts/homologacao/http-diagnostics.ps1` | Parser ASCII estrito compatível com PowerShell 5.1/7 e nomes de grupos obtidos de catálogo local. |
| `scripts/homologacao/process.mjs` | Eventos de inicialização, PID, readiness, pedido de encerramento, exit code e falha de encerramento; evita esperar novamente por filho já encerrado por sinal. |
| `scripts/gate2c-run-local.mjs` | Filtra stdout HTTP; apresenta somente protocolo validado; prepara recibo diagnóstico exclusivo para novas execuções, inclusive com exit não zero. |
| `scripts/gate2c-run-local.ps1` | Apresenta diagnóstico validado antes de propagar falha/timeout. Transporte de credenciais permanece privado em stdin. |
| `scripts/homologacao/inspect-http-run.mjs` | Inspeção READ ONLY do run identificado, contagens e suspeitas externas; claim/recibo pinados e conferidos antes/depois. |
| `scripts/homologacao/cleanup-local.mjs` | Extrai consultas de fronteira para compartilhamento com a inspeção; cleanup mantém os dois bloqueios originais antes de contagem/exclusão. |
| `scripts/gate2b-postgresql-local.ps1` e `.mjs` | Acrescentam opção de inspeção, permitida somente com Verify + Gate2CReadOnly; reaproveitam as verificações físicas, SQL, schema e HBA integral. |
| `scripts/test-http-diagnostics.mjs` e `.ps1` | Testes sem banco/rede/servidor, com doubles em memória e parsing. |
| Este documento e `docs/evidencias/gate2c-http-diagnostics-2026-10-12.json` | Procedimento e resultados desta preparação. |

Arquivos funcionais da aplicação, Better Auth, RBAC, Prisma schema/migrations e configurações PostgreSQL não foram modificados nesta rodada. Alterações anteriores existentes no workspace foram preservadas.

## Diagnóstico futuro

Exemplo ilustrativo, produzido em memória; **não é evidência do run antigo**:

```text
HTTP_DIAGNOSTIC event=case-failed group=9 lastPassed=8 stage=assertion status=429 assertion=HTTP09.A01 reason=assertion-failed pid=none exit=none waitMs=0
HTTP_GROUP 9: primeiro acesso redireciona e bloqueia selecao de organizacao
```

`HTTP09.A01` significa primeira assertion invocada no grupo 9. O contador é reiniciado em cada grupo e também conta assertions dentro dos loops. Se uma operação falhar antes da chamada da assertion, o campo é `none`; uma assertion já aprovada não fica atribuída à falha seguinte. Status é a última resposta disponível na operação atual; `none` significa ausência de resposta. Não são registrados usuário, email, path, Location, response body, header, cookie, token, senha, hash de sessão, URL de conexão, ambiente ou mensagem/stack do erro.

Eventos `case-start`, `case-passed`, `case-failed`, `stage`, `retry` e ciclo do servidor contêm somente enums, IDs de grupo e inteiros limitados. O launcher falha diante de protocolo desconhecido, excesso de eventos ou saída não prevista; nunca transforma FAIL em PASS. O stdout seguro é apresentado antes da exceção PowerShell, incluindo timeout do launcher quando há captura disponível.

Em uma futura execução autorizada e com IDs novos, será criado exclusivamente (`wx`) `.homologacao/receipts/<novo-ApprovalId>-http-diagnostic.json`, com RunId, ApprovalId, nomes canônicos, eventos, exit code do harness e indicação de término por sinal. Não há stderr bruto nesse recibo. `postflight=not-yet-verified` não significa aprovação: o recibo separado `<novo-ApprovalId>-execution-verified.json` continua necessário. Uma morte abrupta do launcher pode impedir a gravação do diagnóstico; nesse caso, não há aprovação presumida nem remoção automática de claim.

## Hipótese de HTTP 429

Evidência técnica local: `node_modules/better-auth/dist/context/create-context.mjs` habilita rate limiting por padrão em produção; `node_modules/better-auth/dist/api/rate-limiter/index.mjs` aplica janela de 10 segundos e máximo de três requests em sign-in. O mesmo arquivo retorna HTTP 429 com `X-Retry-After`. `lib/auth.ts` não sobrescreve esse limite. O harness usa Next start e quatro logins nos grupos 1, 4, 5 e 9. Não troca IP entre requests; Better Auth também pode agrupar requests sem IP confiável no mesmo bucket.

Se os quatro logins ocorreram na mesma janela, o grupo 9 pode ter recebido 429. O run antigo não preservou status/tempos; a hipótese permanece sem comprovação histórica.

Implementado somente no helper de login: resposta 429 pode gerar no máximo três requests, com até 30.000 ms de espera acumulada. Lê `Retry-After` (segundos inteiros ou HTTP-date) e, se ausente, `X-Retry-After` da versão instalada. Header inválido/ausente, espera acima do orçamento ou limite atingido interrompem ou deixam a resposta falhar na assertion original de status 200. 401, 403, 500, timeout, erro de transporte e cookie ausente não recebem retry. O body rejeitado é cancelado, sem leitura/log. Nenhuma política de autenticação ou IP foi alterada.

## Testes executados

- Node: **55/55** cenários em memória/estáticos. Incluem segredo em cada campo, campos extras, mensagens de exceção, fragmentação/limite de stdout, assertion inválida, lifecycle, 429/401/403/500/timeout, limites e HTTP-date, inspeção com anomalias e preservação dos bloqueios de cleanup. Exit zero sem onze aprovações e encerramento registrado, ou acompanhado de evento de falha, não aprova o launcher.
- PowerShell **5.1.26100.9444** e **7.6.5**: **14/14** testes de diagnóstico/parsing em cada runtime; mais **10/10** testes existentes de guards Gate 2C em cada um. Nenhum prompt de senha.
- `node --check`: sete arquivos de execução/helpers aprovados.
- As **30 expressões de assertion**, incluindo operadores, argumentos e valores esperados, mantêm o digest estático `e9a4112912321516cf3a33a4e17155505cd7ccb18b526d58ff61b8f0fa44a0be`; continuam 11 grupos.
- Nove arquivos de migration e schema/lock conferidos estaticamente com os hashes aprovados. Digest migrations: `932b0aa7fa56a78166943f5be347833bc0c86f2ef774f2b266438b2caf9496f4`.

Os testes não instanciam PrismaClient, não executam SQL, requests, Next build/start ou provisionamento. A suíte do inspetor usa objetos em memória que registram SQL como strings e só aceitam SET de leitura/timeouts e SELECT/CTEs sem DML/DDL. A integração real do novo diagnóstico com servidor e a inspeção autenticada ainda não foram executadas.

## Comando preparado: inspeção autenticada READ ONLY

**Não executado nesta rodada.** Usar PowerShell administrativo; digitar somente a senha do migrator no prompt oculto:

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\gate2b-postgresql-local.ps1' -Mode Verify -Gate2CReadOnly -InspectInterruptedHttpRun
```

O comando não requer autorização de escrita e rejeita Apply/PhysicalOnly/ausência de Gate2CReadOnly. Valida instância `7616508317758416964`, serviço NetworkService, listener e destino SQL exclusivamente `127.0.0.1:5432/nvhub_homologacao`, migrator, marcador `85d36568-0231-442b-a999-2553f0d2b8cb`, nove migrations, checksums, catálogo/schema e privilégios. O wrapper mantém a verificação existente do HBA recuperado: SHA-256 `918d201a6932c62570c8e2871a63a253fad49255d78dde0e0c78960675799d31`, conteúdo e descritor completo, incluindo SACL, antes/depois; não recupera ou publica o HBA.

Depois desses guards, a nova inspeção usa transação RepeatableRead explicitamente READ ONLY, statement_timeout 15s e lock_timeout 3s. Entrega em `interruptedHttpRun`:

- Contagens exatas das 13 tabelas, limitadas aos IDs/organizações/emails previstos do run.
- Relações externas nos dois sentidos e referências sem FK contempladas pelos guards de cleanup.
- Contagem do email sintético específico de signup e da organização `homolog-blocked`, incluindo dependências desses candidatos. Não imprime IDs encontrados ou perfis; não atribui automaticamente esses registros ao run.
- IDs/emails/slugs prefixados inesperados e dependências fora do escopo previsto.
- Triggers/functions de fault injection, total de triggers/routines públicos e relações em schemas temporários visíveis no catálogo.
- Claim e recibo conferidos por hash antes/depois, sem remoção; `databaseWritesPerformed=false`.

Qualquer alteração nos hashes das evidências interrompe a inspeção. Anomalias resultam em `cleanupRequiresManualReview=true`. `globalAbsenceOfUnattributedChangesProven=false` é deliberado: sem baseline completo anterior, uma consulta limitada ao run não pode provar ausência de toda alteração arbitrária fora dele. As consultas não acessam `ecommerce` nem ambientes remotos. O próprio inspetor não inicia servidor e não grava recibos.

## Comando preparado: CleanupPlan

**Não executado nesta rodada.** Depois de revisar a inspeção, com o claim ainda presente:

```powershell
$cleanupPlanApprovalId = [guid]::NewGuid()
& 'E:\0. Projetos\NV-Hub\scripts\gate2c-run-local.ps1' -Operation CleanupPlan -RunId 'e3ab7f72-05f3-4389-bbf8-618b7d7af9a7' -ApprovalId $cleanupPlanApprovalId
```

Não passar `-AuthorizedGate2C`. Digitar runtime e migrator somente nos prompts ocultos. O RunId identifica o conjunto antigo a inspecionar; isso não repete o teste HTTP nem reutiliza a aprovação consumida. O ApprovalId do Plan é novo. O Plan mantém o claim, executa transação READ ONLY, conta o escopo conhecido e bloqueia relações externas/artefatos de fault injection.

CleanupPlan não resolve automaticamente signup/organização aleatória. Mesmo se retornar contagens válidas, é obrigatório revisar os candidatos e anomalias do inspetor ampliado. Não inferir segurança fora do escopo a partir de um Plan bem-sucedido.

## Condições para recuperação e nova execução

1. Revisar a saída autenticada completa, com identidade/schema/HBA preservados e claim/recibo exatos. Confirmar ausência de execução concorrente do harness/servidor; não remover o claim manualmente.
2. Se houver candidatos fora do escopo, vínculos externos ou objetos não esperados, interromper. Exigir atribuição verificável e plano específico por IDs/dependências antes de qualquer exclusão; nunca apagar globalmente por slug/email ou por falta de baseline.
3. Obter nova autorização explícita para a limpeza limitada, com ApprovalId exclusivo, após apresentar CleanupPlan e estado dos candidatos. Nenhum comando CleanupApply foi executado ou incluído como ação automática nesta preparação.
4. Após eventual limpeza autorizada, verificar contagens zeradas do escopo, tratamento documentado de candidatos e postflight real, sem confiar apenas em ausência de mensagens. A remoção do claim cabe somente ao fluxo autorizado e verificado.
5. Só então pedir autorização para novo run HTTP, com RunId e ApprovalId novos. Os IDs interrompidos nunca serão reutilizados para testes/provisionamento. A nova observabilidade deve identificar qualquer falha sem ampliar critérios de PASS.

Riscos residuais: causa funcional antiga desconhecida; contagens e estado do servidor atuais ainda não confirmados nesta rodada; registros fora do prefixo podem exigir investigação adicional; interrupção abrupta pode deixar diagnóstico/postflight incompletos. Nenhum desses estados autoriza retomada automática.
