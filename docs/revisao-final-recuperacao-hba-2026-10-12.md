# Revisão da recuperação de ACL do HBA — 12/10/2026

Estado atualizado: **recuperação de ACL executada pelo usuário e concluída às 19:57:42 (-03:00)**. O agente verificou recibo, backups e estado atual somente por leitura. Não retomar bootstrap, criar objetos, executar migrations/seeds ou alterar conteúdo/configuração do PostgreSQL. As seções de preflight e comando abaixo registram a revisão anterior; não são instrução para repetir Apply.

## Fechamento após execução pelo usuário

Recibo privado: `.homologacao/acl-recovery-2b9f28ae-ddae-4d17-9d17-613c4c45fff0/recovery.json`, status acl-recovered, writesPerformed=true, saclPreserved=true, identidade física/SQL/serviço verificadas administrativamente e nenhum bloqueio. O recibo foi lido e validado pelo agente; não foi apenas transcrito do chat.

Verificação posterior somente leitura às 19:58:58 (-03:00): identidade física e serviço confirmados; plano now already-recovered; zero escritas pelo agente. DACL atual coincide com afterSddl do recibo e com a referência histórica: quatro ACEs herdadas, mesma ordem, owner/grupo e herança; somente a ACE explícita redundante foi removida. NetworkService mantém FullControl.

SHA-256 permanece `918d201a6932c62570c8e2871a63a253fad49255d78dde0e0c78960675799d31`; conteúdo atual e published-content.before são byte a byte iguais. Prefixo de quatro regras e cauda original integral foram novamente validados. O descritor completo anterior em base64 foi decodificado e comparado com plan.currentKey; o descritor posterior do recibo coincide com plan.desiredKey. Diretório de backup privado, protegido contra herança e limitado a usuário/SYSTEM/Administradores, verificado.

A execução administrativa leu a SACL com sucesso e preservou seu estado: snapshot anterior e afterSddl registram SACL nula/ausente. Isso é ausência legitimamente verificada, não falha de leitura nem evidência de uma SACL não vazia neste HBA. A preservação de SACL não vazia foi validada nos testes isolados administrativos. O token do agente continua sem capacidade de reler a SACL real; a comprovação dessa parte vem do recibo administrativo e seus pós-checks.

Nenhum SQL de escrita, bootstrap, reload, criação de objetos ou migration foi executado pelo script de recuperação. A verificação SQL autenticada do próprio Apply passou; não foi repetida pelo agente. Os bancos/roles existentes foram comparados com o snapshot do incidente pelo preflight. Não inferir auditoria de dados das aplicações, pois essa comparação é de metadados e privilégios.

Reversão continua separada, exige nova autorização e deve usar este diretório de evidências, seguindo o procedimento abaixo. Não repetir a recuperação nem iniciar o bootstrap automaticamente.

## Evidências atuais

Inspeção física e de arquivos realizada às 19:41 (-03:00), 12/10/2026:

| Verificação | Resultado |
| --- | --- |
| PostgreSQL | 16.15; system identifier `7616508317758416964` confirmado por pg_controldata |
| Serviço | postgresql-x64-16, Running, conta NT AUTHORITY\NetworkService, caminhos PostgreSQL 16 esperados |
| Porta | listeners 5432 pertencem ao postmaster PID 6816 no instante da leitura; PID não é fixado como identidade permanente |
| HBA | 6.027 bytes, SHA-256 `918d201a6932c62570c8e2871a63a253fad49255d78dde0e0c78960675799d31` |
| Conteúdo | prefixo NV Hub exato de 388 bytes + todos os 5.639 bytes originais; quatro regras sem duplicação |
| Referência | pg_hba.conf.backup-20261012-141039 no diretório PostgreSQL; hash `ef22bb9557eb84f3dbedbb3219120ee95028fc7ada5f1d2fcc16d7f05d41eabf` |
| Tentativa | recibo da2f39c3-ac78-4688-be5c-bd7832f62c41 verificado, estágio hba-atomic-publication, hbaApplied=true; nenhuma migration/seed |
| ACL | 5 ACEs atuais contra 4 históricas; única diferença permitida: ACE explícita Allow FullControl para o usuário, índice zero |
| Owner/grupo | owner Administradores; grupo usuário local; ambos iguais à referência |
| Herança/DACL | não protegida, auto-herdada; mesmas flags e quatro ACEs herdadas na mesma ordem da referência |
| NetworkService | uma ACE herdada FullControl no arquivo, máscara 0x001F01FF; regras Allow no diretório para ReadAndExecute e FullControl |
| SACL real | ainda não lida nesta revisão: token do agente não possui SeSecurityPrivilege; **não inferir ausência da SACL** |
| Catálogo atual autenticado | pendente de simulação interativa READ ONLY; não reutilizar a inspeção antiga como confirmação atual |

As regras do prefixo, já publicadas, são exatamente:

```text
host nvhub_homologacao nvhub_homolog_runtime,nvhub_homolog_migrator 127.0.0.1/32 scram-sha-256
host all nvhub_homolog_runtime,nvhub_homolog_migrator 0.0.0.0/0 reject
host all nvhub_homolog_runtime,nvhub_homolog_migrator ::0/0 reject
local all nvhub_homolog_runtime,nvhub_homolog_migrator reject
```

A recuperação não acrescenta/reordena/remove regras HBA. O listener continua em todas as interfaces IPv4/IPv6, estado preexistente que esta recuperação de ACL não modifica nem certifica como protegido por firewall.

## Testes administrativos informados

O usuário informou aprovação de **62 testes no Windows PowerShell 5.1 e 62 no PowerShell 7.6.5**, auditPending=0, realPostgresqlWrites=0, nenhuma assertion/falha. As verificações after-native-repair e after-idempotent-pass não apresentaram propriedades divergentes; a SACL real não vazia das fixtures foi preservada. Fonte: relato do terminal pelo usuário; saída integral não anexada. Esses resultados certificam as fixtures, não a leitura da SACL do HBA real.

O agente executou 45 verificações disponíveis em cada runtime com token não administrativo e confirmou bloqueio obrigatório do caminho auditado sem SeSecurityPrivilege (erro 1300). Regressões anteriores de segurança, guards, JSON, bytes HBA e File.Replace passaram. Não houve escrita no PostgreSQL.

## Preflight somente leitura necessário

Executar em PowerShell administrativo, antes de autorizar recuperação real:

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\recover-postgresql-local-hba.ps1' -EvidenceRunId 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -Mode Simulate -VerifySqlIdentity
```

A senha deve ser digitada somente no prompt oculto do psql; não enviar senha no chat. Não grava arquivos, não altera ACL e não faz reload. A consulta usa BEGIN READ ONLY/SELECT/ROLLBACK. Esperado: physicalIdentityVerified=true, sqlIdentityVerified=true, administratorToken=true, currentAuditReadable=true, plan.state=remove-single-explicit-duplicate, applyBlockedReasons vazio, writesPerformed=false. O descritor completo retornado é o snapshot atual; não confundir SACL nula legitimamente lida com SACL ilegível.

O plano preserva a SACL **atual**, owner, grupo e herança; não copia SACL da referência histórica nem ACL do backup privado. Se o HBA real tiver SACL ausente/vazia legitimamente lida, o reparo preserva esse estado; isso não substitui os testes de preservação de SACL não vazia, já realizados em fixtures.

## Comando definitivo reservado à autorização futura

**Comando histórico da operação já concluída — não repetir.** A execução foi realizada pelo usuário em PowerShell administrativo:

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\recover-postgresql-local-hba.ps1' -EvidenceRunId 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -Mode Apply -RepairAclOnly -AuthorizedRecovery -VerifySqlIdentity
```

O comando revalida a instância física e autenticada, recibo/hash/prefixo/referência, ACL, catálogo e ausência de objetos NV Hub; exige administrador e SACL legível. Antes de escrever DACL, abre handle fixado no HBA e repete comparações de descritor/hash/referência. Cria backup verificável do conteúdo publicado e do descritor completo anterior em diretório privado `.homologacao/acl-recovery-UUID`.

O efeito esperado é remover **uma ACE explícita redundante**, mantendo as quatro herdadas e seu acesso, inclusive NetworkService. A API de escrita usa somente SetSecurityInfo com DACL_SECURITY_INFORMATION (4); não grava conteúdo, owner, grupo ou SACL. Não substitui o arquivo nem faz reload. Pós-checks comparam descritor completo e SHA-256; status esperado acl-recovered. Se já estiver corrigido, retorna already-recovered sem escrita de DACL; ainda poderá gerar evidências privadas de inspeção/backup.

## Privilégio, interrupção e reversão

SeSecurityPrivilege é habilitado temporariamente apenas para abrir o handle com ACCESS_SYSTEM_SECURITY; o código verifica sua habilitação e restaura o estado anterior, inclusive em erro. Não concede privilégios ao usuário ou serviço. O handle mantém o direito de leitura da SACL; escrever DACL exige WRITE_DAC, sem necessidade de manter SeSecurityPrivilege habilitado. Falha ao habilitar/restaurar ou ler a SACL bloqueia a operação. Testes verificaram habilitação na abertura e restauração; instrumentação registra leituras e escrita nativa.

Conteúdo/ACL diferentes, referência inesperada, instância/serviço/porta divergentes ou mudança de catálogo interrompem a execução. Uma mudança detectada antes da escrita de DACL impede o reparo. Falha após a escrita preserva o snapshot e registra stopped-on-failure e tentativa de escrita; não continua bootstrap nem executa rollback cego.

Reversão de ACL exige nova autorização: identificar o diretório de evidências correto, revalidar instância/hash/estado pós-reparo e snapshot completo anterior, assegurar ausência de alterações concorrentes e restaurar **somente a DACL anterior**, pelo mesmo mecanismo de handle e escrita DACL-only. Conferir SACL, owner/grupo, herança e conteúdo antes/depois. Isso recoloca a ACE redundante anterior. Não usar ACL herdada do backup privado. O procedimento é documentado; não há comando de rollback automático preparado/autorizado nesta revisão.

Reversão de conteúdo é outra operação: exigiria inspeção dos objetos/LOGIN/consumidores e nova autorização, publicação atômica previamente validada com preservação do descritor completo e validação das conexões. Recuperação de ACL não autoriza remover as quatro regras de isolamento.

Riscos residuais: outro administrador pode alterar ACL entre verificações, pois o handle impede escrita/substituição de conteúdo, mas não fornece compare-and-swap de segurança; executar sem edições concorrentes. Mudança legítima de catálogo posterior ao incidente também bloqueia o script e exige revisão, sem bypass. Antivírus/backup podem causar sharing violations; interromper e diagnosticar, sem relaxar o compartilhamento. Falha de processo/disco pode interromper gravação das evidências; preservar os snapshots anteriores e verificar estado antes de qualquer nova tentativa. A recuperação não resolve a exposição preexistente do listener, não retoma bootstrap e não cria objetos.
