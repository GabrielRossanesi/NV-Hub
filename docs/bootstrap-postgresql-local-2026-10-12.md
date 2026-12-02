# Bootstrap local autorizado — 12/10/2026

## Comando definitivo

**Procedimento histórico substituído.** A ACL foi recuperada pelo usuário e as quatro regras já estão publicadas. O script atual não publica HBA nem faz reload; o comando antigo abaixo foi bloqueado. A retomada exclusiva de objetos, ainda sem autorização de execução, está em [Retomada segura do bootstrap](retomada-bootstrap-postgresql-local-2026-10-12.md). As descrições e a reversão abaixo registram o procedimento anterior e **não devem ser executadas**; a retomada mantém HBA/ACL intactos inclusive na reversão dos objetos.

Em PowerShell **administrativo**, execute esta linha única (funciona em qualquer diretório):

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\bootstrap-postgresql-local.ps1' -AuthorizedBootstrap
```

Autorização do usuário nesta conversa: criar exclusivamente banco `nvhub_homologacao`, roles runtime/migrator, marcador de homologação e prefixo HBA dessas roles; backup, validação/reload/evidências e preparação de reversão. Não inclui migrations, seed, testes com escrita, alteração dos bancos existentes, produção/remotos, deploy ou Git.

Senhas são digitadas exclusivamente nos prompts ocultos do psql: administrativa para inspeção/bootstrap e reconexão, novas senhas de runtime/migrator com confirmação, e novamente cada senha dedicada para verificar conexões READ ONLY. Usar senhas fortes próprias. Não informar ao agente, não usar PGPASSWORD, argumentos, transcript, screenshots ou arquivos. O script não recebe senhas como parâmetro, não grava stdout/stderr bruto e não persiste credenciais. O psql usa `-X`, sem psqlrc/log/echo/histórico interativo; `\password` evita senha clara em SQL/histórico. [psql PostgreSQL 16](https://www.postgresql.org/docs/16/app-psql.html).

## Verificações e ordem

1. Exigir token administrativo Windows, serviço/paths/PID da porta esperados e identificador físico 7616508317758416964. Inspeção SQL autenticada READ ONLY confirma identidade, versão 16, IPv4/porta, diretórios, HBA e ausência dos três nomes. Se existir qualquer nome, parar, sem reutilizar. Registrar metadados de bancos existentes (OID, owner, encoding, collation, conexão, ACL/config fingerprints), sem tabelas de aplicações.
2. Criar diretório privado `.homologacao/bootstrap-UUID`, ACL restrita ao usuário atual/SYSTEM/administradores. Backup HBA original com SHA-256 conferido contra os bytes lidos. Pré-validar offline o prefixo exato, seis regras originais conhecidas e preservação byte a byte; rejeitar trust, includes inesperados, alterações concorrentes e encoding não reconhecido. Revalidar identidade física e hash original imediatamente antes da publicação; snapshot SQL expira em dez minutos.
3. Publicar somente HBA por substituição atômica no mesmo diretório, preservando ACL; não mudar postgresql.conf, listen_addresses, firewall nem reiniciar/parar serviço. No Windows, novas conexões já usam o HBA modificado imediatamente. A pré-validação é offline; o parser nativo pg_hba_file_rules lê o caminho configurado e é consultado **depois da publicação**, antes de qualquer criação SQL. Não alegar parser nativo de arquivo candidato arbitrário. [HBA Windows](https://www.postgresql.org/docs/16/auth-pg-hba-conf.html), [pg_hba_file_rules](https://www.postgresql.org/docs/16/view-pg-hba-file-rules.html).
4. Pela sessão administrativa, revalidar destino/ausência de nomes, exigir exatamente dez regras e prefixo esperado sem erros/trust; solicitar pg_reload_conf e comprovar pg_conf_load_time posterior. Se qualquer verificação falhar, interromper, sem criar banco/roles.
5. Bootstrap SQL protegido: roles NOLOGIN/NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOINHERIT/NOREPLICATION/NOBYPASSRLS (limites 8 runtime/3 migrator); banco UTF8 novo, owner postgres; CONNECT somente concedido no banco novo; USAGE em public às duas roles, CREATE apenas ao migrator. Revogar PUBLIC somente no banco novo. Controle admin-owned com UUID/ambiente/banco/identidade da instância, marker SELECT para roles e helper de leitura administrativo protegido. Não conceder roles globais. Não criar tabelas de aplicação.
6. Definir senhas por `\password`; conferir somente booleano de existência/formato SCRAM, sem retornar hashes. Habilitar LOGIN das duas roles em uma transação somente após isolamento e senhas válidos. Falha deixa roles NOLOGIN ou estado parcial registrado, sem prosseguir.
7. Coletar catálogo/marcador/HBA, comparar metadados/ACLs/config dos bancos existentes, exigir public vazio e grants limitados. Conectar com cada role ao banco novo em READ ONLY; usar marcador/helper para confirmar destino. Dezesseis tentativas sem senha (duas roles × quatro bancos anteriores × IPv4/IPv6) devem falhar **por rejeição HBA**, não apenas por ausência de senha. Nenhuma tabela desses bancos é lida. Verificar hash final HBA e identidade física.

CONNECT pode continuar verdadeiro via PUBLIC nos catálogos dos bancos anteriores; **a autorização efetiva de conexão é bloqueada pelo HBA**. Não alterar ACLs desses bancos para contornar a herança. Não afirmar ausência do bit ACL CONNECT. As tentativas negativas e a ordem do HBA comprovam a barreira efetiva.

“Bancos anteriores preservados” significa nenhuma DDL/DML em suas tabelas/schemas, owners, ACLs ou configurações; fingerprints de metadados são comparados. Criação de roles/banco necessariamente altera catálogos compartilhados do cluster e pode gerar WAL/estatísticas; não se promete imutabilidade física de arquivos ou tamanhos durante um servidor ativo.

## Evidências e interrupções

Histórico em 12/10/2026: após o cancelamento inicial do UAC, a execução manual `52d207ba-15c2-4a72-9410-352c3545ff87` realizou inspeção autenticada somente leitura e backup, mas parou em `hba-atomic-publication`, antes da chamada aos arquivos SQL de reload/criação. Seu recibo registra `stopped-on-failure` e `hbaApplied=false`; naquele momento HBA e backup tinham SHA-256 `ef22bb9557eb84f3dbedbb3219120ee95028fc7ada5f1d2fcc16d7f05d41eabf`. A tentativa posterior `da2f39c3-ac78-4688-be5c-bd7832f62c41` publicou o conteúdo (hash `918d201a6932c62570c8e2871a63a253fad49255d78dde0e0c78960675799d31`), mas parou por divergência de ACL antes de qualquer SQL de criação. Não há evidência de bootstrap concluído.

Causa e correção: PowerShell converte `$null` em string vazia no terceiro parâmetro string de `File.Replace`; o .NET rejeita esse caminho de backup vazio antes da substituição. A chamada agora usa `[System.Management.Automation.Language.NullString]::Value` para fornecer null real ao .NET. O backup privado verificado permanece obrigatório; substituição atômica e validações de hash/ACL/identidade foram preservadas. [NullString](https://learn.microsoft.com/en-us/dotnet/api/system.management.automation.language.nullstring), [File.Replace](https://learn.microsoft.com/en-us/dotnet/api/system.io.file.replace).

O teste `scripts/test-bootstrap-file-replace.ps1` reproduziu o erro antigo e validou a chamada real corrigida em PowerShell 5.1.26100.9444 e 7.6.5, somente com arquivos temporários. Verifica conteúdo/ACL preservada, nomes com espaços/Unicode e falha segura quando a origem está ausente. Nenhuma escrita PostgreSQL ocorreu nesse teste. O candidato abandonado `C:\Program Files\PostgreSQL\16\data\pg_hba.nvhub-52d207ba-15c2-4a72-9410-352c3545ff87.tmp` foi preservado; não é o HBA ativo e não deve ser aplicado manualmente. A nova execução gera outro UUID, reinspeciona os nomes e a instância e cria outro backup; não reutiliza nem retoma a execução interrompida.

Diretório privado por execução: `receipt.json` (status/UUID/hash/escopos), `pg_hba.conf.original` (backup), `before.json`, `reload.json`, `catalog.json`, duas verificações dedicadas READ ONLY e `rejections.json`. Nenhum deles contém senha/hash de senha. `aclDigest`/`settingsDigest` são fingerprints de metadados, não credenciais.

Sucesso exige receipt.status **bootstrap-verified**, roles limitadas, marcador exato, dez regras HBA válidas, reload observado, bancos anteriores preservados e dezesseis rejeições comprovadas. Se houver falha, receipt registra a etapa; o script para. **Não restaurar automaticamente o HBA original após criar roles LOGIN**, pois isso removeria o isolamento. Não rerodar bootstrap sobre objetos parciais; analisar evidências e obter autorização de reparo restrito. Um arquivo SQL com erro não é prova de rollback das etapas já commitadas (CREATE DATABASE ocorre fora de transação).

## Reversão preparada — não executar agora

Reversão destrutiva deve ser expressamente confirmada antes de executada. Primeiro identificar receipt/UUID/SHA e estado real; não presumir que nomes pertencem a este run.

1. Revalidar instância e marker UUID do run no banco novo; conferir public ainda vazio, ausência de migrations/dados e ownership previsto. Se houver dados, relações inesperadas ou outro consumidor, parar e revisar recuperação.
2. Enquanto o prefixo HBA ainda está ativo, colocar **somente as duas roles criadas pelo run** em NOLOGIN. Conferir sessões por pid/usename/datname (não registrar query), terminar apenas conexões dessas roles no banco de homologação. Não encerrar sessões de postgres/ecommerce/outros aplicativos.
3. Conectado ao maintenance postgres, depois da validação de ownership e ausência de consumidores, remover somente o banco novo (sem FORCE), depois as duas roles (sem DROP OWNED/CASCADE). Comandos de referência, que não foram executados:

```sql
ALTER ROLE nvhub_homolog_runtime NOLOGIN;
ALTER ROLE nvhub_homolog_migrator NOLOGIN;
-- Validar identidade/UUID/estado e sessoes ANTES dos comandos abaixo.
DROP DATABASE nvhub_homologacao;
DROP ROLE nvhub_homolog_runtime;
DROP ROLE nvhub_homolog_migrator;
```

4. Restaurar backup HBA somente se SHA-256 dele coincidir com originalHbaSha256 e o HBA atual coincidir com candidateHbaSha256. Se terceiro alterou o arquivo, não sobrescrever; revisar apenas o bloco NV Hub. Usar substituição atômica no mesmo diretório, preservar ACL e confirmar SHA original. Não compor caminhos de exclusão/movimentação fora do diretório fixo PostgreSQL/16/data.
5. Conferir HBA pelo parser nativo, solicitar reload e confirmar carregamento; verificar que as seis regras originais reapareceram, postgres continua SCRAM e metadados dos bancos anteriores não mudaram. Preservar backup e recibos para rastreabilidade.

Se a falha ocorreu antes de criar qualquer role/banco, a reversão pode consistir apenas em restaurar o HBA verificado e reload; confirmar ausência dos objetos antes. Se o bootstrap foi parcial, não habilitar roles nem remover isolamento para “tentar novamente”.
