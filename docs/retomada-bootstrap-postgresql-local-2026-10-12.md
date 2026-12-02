# Retomada exclusiva dos objetos de homologação — 12/10/2026

Estado: **bootstrap local concluído e evidências conferidas somente leitura às 20:29:01 (-03:00).** Após a autorização “pode continuar”, a execução administrativa do usuário criou banco/duas roles/marcador/controle e registrou `bootstrap-verified`. A execução seguinte retornou `already-bootstrapped`, sem novas escritas. HBA, descritor completo e acesso NetworkService foram preservados; publicação e reload foram pulados. Migrations, seeds, testes de integração com escrita, deploy, commit e push permanecem fora da autorização.

## Resultado da execução autorizada

- Run concluído: `846bff54-f455-4e3f-ab09-863a49209d33`, de 20:21:19 a 20:23:47 (-03:00); recibo privado `.homologacao/bootstrap-846bff54-f455-4e3f-ab09-863a49209d33/receipt.json`.
- Banco `nvhub_homologacao`, owner postgres; marcador `85d36568-0231-442b-a999-2553f0d2b8cb` vinculado à instância `7616508317758416964`, ambiente homologacao e modo postgres-local. `public` sem tabelas de aplicação.
- Ambas as roles com LOGIN/SCRAM e os privilégios mínimos descritos abaixo, sem memberships ou privilégios administrativos. Duas conexões READ ONLY ao banco novo confirmadas.
- Dezesseis combinações únicas de role/banco anterior/IPv4 ou IPv6 rejeitadas pelo HBA. Inventário, owners, ACLs/configurações dos quatro bancos anteriores e atributos das roles preexistentes iguais entre snapshots. Essa comparação não é um checksum de todos os dados de aplicação.
- SHA-256 do HBA inalterado; owner/grupo/DACL/herança atuais conferidos pelo agente. Descritor completo incluindo SACL conferido pela execução administrativa e pela revalidação idempotente de 20:24:57; o agente não dispõe de SeSecurityPrivilege para uma leitura independente da SACL real.
- Reexecução administrativa: `status=already-bootstrapped`, `catalogState=complete-candidate`, `postgresqlObjectsWritten=false`. Não repetir o bootstrap como rotina de testes.

Há também um recibo anterior `bf229e4d-41bd-4f8f-ab4f-3276b7410141`, interrompido em object-creation às 20:20:39. Ele foi preservado; não contém mensagem suficiente para determinar a causa ou comprovar ausência de escrita isoladamente. O before.json do run concluído, posterior a essa tentativa, confirma banco/roles ausentes antes da criação bem-sucedida. Não foi executado rollback nem adotado estado parcial.

Conferência estruturada: `docs/evidencias/bootstrap-resume-verification-2026-10-12.json`. Nenhuma alteração de código foi necessária após o resultado informado; somente evidências e documentação foram atualizadas. Gate 2A de bootstrap/isolamento/conexões concluído; Gate 2B continua pendente de preparação, revisão e autorização próprias.

## Histórico da preparação e do Plan autenticado

Às 20:10:50 (-03:00), inspeção somente leitura confirmou instância `7616508317758416964`, serviço PostgreSQL 16/NetworkService e plano ACL `already-recovered`. HBA mantém SHA-256 `918d201a6932c62570c8e2871a63a253fad49255d78dde0e0c78960675799d31`, prefixo exato de quatro regras e bytes originais intactos. A recuperação executada pelo usuário está no diretório privado `.homologacao/acl-recovery-2b9f28ae-ddae-4d17-9d17-613c4c45fff0`.

O usuário executou Plan administrativo e informou sucesso: status=ready-to-create, identidade física/SQL verificadas, catalogState=empty, descritor completo e acesso NetworkService verificados, HBA already-recovered com publicação/reload pulados e postgresqlObjectsWritten=false. A ausência dos objetos foi confirmada nessa inspeção autenticada. O processo do agente não possui SeSecurityPrivilege. Apply repete todo o preflight, sem aceitar relatório antigo como autorização ou prova atual.

## Comandos utilizados — registro histórico

O bootstrap já está concluído. Os comandos abaixo documentam o procedimento aprovado; não são uma instrução para executá-lo novamente.

Primeiro, em PowerShell administrativo, **somente leitura**:

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\bootstrap-postgresql-local.ps1' -Mode Plan -ResumeRecoveredHba -AclRecoveryRunId '2b9f28ae-ddae-4d17-9d17-613c4c45fff0'
```

Plan não grava evidências nem altera arquivos/objetos do PostgreSQL. Solicita a senha administrativa apenas no prompt oculto do psql. Esperado, se o catálogo continuar vazio: status=ready-to-create, catalogState=empty, hbaState=already-recovered, hbaPublicationSkipped=true, hbaReloadSkipped=true, fullDescriptorVerified=true, postgresqlObjectsWritten=false. Também comprova as regras efetivas por quatro conexões novas rejeitadas pelo HBA, sem senha e sem consulta a tabelas de outros bancos.

**Comando autorizado após Plan aprovado. Executar uma vez no terminal administrativo; não repetir em caso de falha:**

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\bootstrap-postgresql-local.ps1' -Mode Apply -ResumeRecoveredHba -AclRecoveryRunId '2b9f28ae-ddae-4d17-9d17-613c4c45fff0' -AuthorizedBootstrap
```

O comando antigo com apenas -AuthorizedBootstrap falha antes de qualquer conexão. Plan rejeita flags de autorização de escrita. Apply exige -AuthorizedBootstrap e o modo de retomada explícito. Nenhuma flag autoriza produção ou outra instância.

## Execução preparada

1. Exigir administrador, serviço/conta/diretórios esperados, listener 5432 do postmaster e system identifier físico fixado. Rejeitar reparse points. Validar diretório privado e recibo da recuperação concluída, backup publicado e descritor anterior. Não chamar recuperação ACL nem restaurar backup.
2. Abrir HBA somente leitura, com ACCESS_SYSTEM_SECURITY para ler owner/grupo/DACL/SACL. Não solicitar WRITE_DAC nem GENERIC_WRITE. SeSecurityPrivilege é temporário na abertura e restaurado pelo componente já testado. Sem SACL legível, parar; nenhum fallback permite criação. Manter o handle até o final, bloqueando escrita/substituição de conteúdo.
3. Exigir hash publicado fixado, prefixo/cauda original exatos e descritor completo atual igual ao afterSddl do recibo administrativo. Exigir plano already-recovered e quatro ACEs herdadas na ordem histórica, inclusive NetworkService. Qualquer alteração de SACL, owner, grupo, DACL ou herança desde a recuperação bloqueia a retomada.
4. Inspeção SQL READ ONLY com destino explícito 127.0.0.1:5432, postgres/postgres, -X/-W, UTF-8 e ON_ERROR_STOP. Limpar/restaurar variáveis PG herdadas, usar PGPASSFILE apontando para caminho inexistente; não aceitar PGPASSWORD, URL ou senha em argumentos. Confirmar instância/diretórios/porta/versão/autenticação, dez regras válidas e metadados dos bancos/roles preexistentes iguais ao snapshot do incidente.
5. Classificar o catálogo conforme a seção de idempotência. Se vazio e Apply autorizado, gerar UUIDs novos de execução e banco; criar diretório privado de evidências, salvar e verificar snapshot de HBA/descritor completo e before.json. HBA ativo não é aberto para escrita, não é substituído e não recebe reload.
6. Revalidar identidade física, descritor/hash e prazo de dez minutos antes da chamada SQL de criação. Na mesma sessão autenticada da primeira DDL, bootstrap-preflight-local.sql revalida identidade/diretórios/SCRAM, prefixo nativo e ausência dos três nomes em transação READ ONLY. Um lock advisory de sessão serializa a primeira fase com outros bootstraps que seguem este protocolo; é liberado quando psql troca de conexão para o banco novo. Não impede operações de outros administradores.
7. Criar duas roles inicialmente NOLOGIN em uma transação, com comentários de proveniência vinculando run UUID, UUID do marcador e instância. Criar somente nvhub_homologacao, owner postgres, UTF8, a partir de template0, e comentar a mesma proveniência. CREATE DATABASE fica fora de transação; erros podem deixar estado parcial, que não é adotado automaticamente. [PostgreSQL 16: CREATE DATABASE](https://www.postgresql.org/docs/16/sql-createdatabase.html).
8. No banco novo, revogar privilégios PUBLIC somente nele; conceder CONNECT às duas roles, USAGE em public a ambas e CREATE em public apenas ao migrator. Criar schema de controle, tabela singleton de identidade e helper administrativo somente leitura, com search_path fixo e EXECUTE público revogado. UUID/ambiente/modo/banco/system identifier ficam vinculados; roles recebem SELECT no marcador, sem escrita ou CREATE no controle. Nenhuma tabela de aplicação é criada.
9. Definir senhas por prompts ocultos de \password, exigir verificadores SCRAM e isolamento válido; só então habilitar LOGIN das duas roles em uma transação. O script não recebe nem registra senhas/hashes de senha. Usar senhas fortes diferentes para runtime/migrator/admin; não usar transcript, capturas ou copiar senhas para chat/arquivos. [PostgreSQL 16: psql](https://www.postgresql.org/docs/16/app-psql.html).
10. Coletar catálogo e marcador em READ ONLY; comparar grants e metadados dos bancos e atributos das roles preexistentes. Confirmar public vazio, proveniência e proteção do controle. Conectar com cada role ao banco novo em READ ONLY; comprovar dezesseis rejeições HBA aos quatro bancos anteriores via IPv4/IPv6. Conferir novamente descritor completo, hash e identidade física; emitir BOOTSTRAP_VERIFIED e recibo bootstrap-verified.

## Privilégios e limites

| Objeto | Privilégios preparados |
| --- | --- |
| nvhub_homolog_runtime | LOGIN após SCRAM, limite 8 conexões; CONNECT no banco novo; USAGE public/controle; SELECT marcador; EXECUTE helper de inspeção |
| nvhub_homolog_migrator | Os mesmos acessos, limite 3; adicional CREATE somente em public |
| Ambas | NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOINHERIT, NOREPLICATION, NOBYPASSRLS; sem memberships, CREATE/TEMP no banco ou escrita no marcador |
| Banco/controle | Owner postgres; sem revogar/alterar grants dos quatro bancos preexistentes |

CONNECT pode ser herdado via PUBLIC nos bancos anteriores; não se modifica suas ACLs. A barreira efetiva de acesso das novas roles a esses bancos é o HBA restrito já publicado, comprovado nas conexões negativas. Não alegar ausência do bit CONNECT em todos os bancos. Nenhum privilégio de aplicação, migration, seed ou configuração de ambiente web é concedido nesta etapa.

## Idempotência e interrupção

- **Vazio:** planejar/criar somente os três nomes novos e o marcador/controle; nunca tocar no HBA.
- **Concluído:** exigir banco + duas roles, um único recibo privado bootstrap-verified do protocolo resume-objects-only-v1, mesmo recovery ID/instância/hash, marker UUID e proveniência exatos, grants mínimos e public ainda vazio. Retornar already-bootstrapped, sem recriar objetos, trocar senha, alterar LOGIN ou gerar nova execução. Plan e Apply usam essa verificação. Após migrations ou mudanças legítimas, o bootstrap deixa de ser reutilizável e bloqueia até revisão.
- **Parcial/desconhecido:** parar, sem CREATE IF NOT EXISTS, adoção, concessão de privilégios ou rotação automática de credenciais. Mesmo que os três nomes existam, ausência de recibo verificado bloqueia. A idempotência não promete concluir automaticamente uma execução interrompida.

O receipt registra UUIDs/proveniência antes da primeira DDL e objectCreationAttempted antes de chamar psql. Erro posterior marca stopped-on-failure com etapa e preserva evidências. Não interpretar erro como rollback de comandos já commitados; não repetir Apply sobre estado parcial. Não executar rollback automático.

Riscos residuais: outro administrador pode mudar ACL/catalogo entre verificações; o handle fixa conteúdo, mas não oferece compare-and-swap de segurança. Executar sem edições concorrentes. Compartilhamento bloqueado, catálogo/SACL alterados, timeout ou metadados inesperados devem interromper sem relaxar guards. Listener de rede preexistente permanece fora do escopo. A DDL nova altera catálogos compartilhados/WAL; preservação dos bancos anteriores se refere a seus dados/schemas/owners/grants/configurações, não à imutabilidade física do cluster.

## Reversão restrita aos novos objetos — nova autorização obrigatória

Não alterar HBA, regras, ACL, conta de serviço ou autenticação de outros usuários durante a reversão. Não executar novamente recuperação de ACL. Preservar recibos/backup de conteúdo e descritor completo.

1. Revalidar instância/destino/hash/descritor e o run privado que criou os objetos. Confirmar comentários de proveniência nos objetos existentes, owner postgres, marker UUID/instance ID quando presente, public vazio e ausência de migrations/dados/consumidores desconhecidos. Para estado parcial, demonstrar ownership pelo recibo/proveniência; ausência de prova bloqueia remoção por nome.
2. Após autorização de reversão, colocar somente as duas roles comprovadamente criadas pelo run em NOLOGIN, se existirem. Verificar sessões sem registrar texto de queries; encerrar somente sessões dessas roles no banco novo, mediante escopo autorizado. Sessões de outros usuários/consumidores exigem revisão; não terminar sessões de postgres em outros bancos.
3. Conectado ao maintenance postgres, remover somente o banco novo, sem FORCE, depois as duas roles, sem CASCADE/DROP OWNED. Se houver dependências externas ou sessões inesperadas, parar. Comandos de referência **não executados**, dependentes das verificações/autorização acima:

```sql
ALTER ROLE nvhub_homolog_runtime NOLOGIN;
ALTER ROLE nvhub_homolog_migrator NOLOGIN;
-- Depois de conferir run, proveniencia, marcador, ausencia de dados e sessoes:
DROP DATABASE nvhub_homologacao;
DROP ROLE nvhub_homolog_runtime;
DROP ROLE nvhub_homolog_migrator;
```

4. Conferir ausência somente dos objetos do run, metadados dos bancos/roles anteriores preservados e HBA/ACL/hash iguais ao estado recuperado. As quatro regras podem permanecer sem roles e não devem ser removidas nessa reversão. Preservar evidências para permitir uma nova preparação/autorização.

## Arquivos e validação

Alterados/preparados nesta rodada: scripts/bootstrap-postgresql-local.ps1; scripts/homologacao/bootstrap-resume-validation.ps1; scripts/homologacao/bootstrap-preflight-local.sql; scripts/homologacao/bootstrap-postgres-local.sql; scripts/homologacao/bootstrap-evidence-local.sql; scripts/test-bootstrap-resume.ps1; scripts/test-bootstrap-file-replace.ps1; este guia; banner histórico em docs/bootstrap-postgresql-local-2026-10-12.md; evidência em docs/evidencias/bootstrap-resume-preparation-2026-10-12.json.

57 contratos puros de retomada passaram inicialmente em PowerShell 5.1.26100.9444 e 7.6.5. Depois do Plan aprovado, foi ajustada somente a emissão de System.Threading.Tasks.VoidTaskResult: a espera stderrTask.GetAwaiter().GetResult() recebeu cast [void], sem remover a espera ou capturar/ignorar exceções. Dois contratos adicionais verificam ausência de saída/perda de bytes e propagação de erro assíncrono; **59 contratos passaram em cada runtime**. Os 23 contratos JSON, 11 fixtures HBA e regressão da API File.Replace histórica em arquivos temporários passaram em ambos; o teste também exige ausência de File.Replace no bootstrap atual. Guards gerais/locais: 52 + 39 aprovados sem conexão. Fonte revisada confirma ausência de chamada a recuperação, SetDacl, publicação ou reload no caminho de retomada.

Os testes isolados não executaram DDL em PostgreSQL. A criação real foi posteriormente executada pelo usuário no terminal administrativo, sob autorização exclusiva de bootstrap, e validada pelos recibos e probes descritos no início deste guia. Gate 2A de bootstrap/isolamento/conexões concluído. Gate 2B continua sem migrations, grants de aplicação posteriores às migrations, seeds ou integrações com escrita. Não há autorização de produção/Git/deploy.
