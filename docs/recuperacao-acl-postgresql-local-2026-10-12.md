# Preparação da recuperação de ACL — 12/10/2026

## Estado e autorização

Autorizado nesta rodada: implementar mecanismos, documentar e testar em arquivos temporários isolados. Não autorizado: aplicar no HBA real, restaurar conteúdo/permissões reais, bootstrap, migrations, seeds, criação de banco/roles, configuração remota, commit/push/deploy. A autorização anterior de bootstrap não é reutilizada para esta recuperação.

O HBA real permanece publicado, com 6.027 bytes e SHA-256 `918d201a6932c62570c8e2871a63a253fad49255d78dde0e0c78960675799d31`. São 388 bytes de prefixo NV Hub e todos os 5.639 bytes originais, SHA-256 `ef22bb9557eb84f3dbedbb3219120ee95028fc7ada5f1d2fcc16d7f05d41eabf`. As quatro regras já são efetivas em novas conexões Windows. Nenhuma nova regra será acrescentada pela recuperação.

Incidente fixado: `da2f39c3-ac78-4688-be5c-bd7832f62c41`, instância `7616508317758416964`, marcador planejado (não criado) `007b66eb-3560-47d2-8789-d4ab64848968`. O recibo tem `stopped-on-failure`, `hba-atomic-publication`, `hbaApplied=true`, migrations/seeds false. Conforme inspeção posterior fornecida pelo usuário, banco e roles NV Hub ainda não existem. Os arquivos SQL de criação não foram chamados.

## Diagnóstico e comparação

O conteúdo tem o hash correto. A DACL atual difere do backup histórico do próprio diretório PostgreSQL e do temporário preservado da primeira tentativa por uma ACE explícita Allow FullControl (`0x001F01FF`) para SID `S-1-5-21-1130675414-3945498512-1250117646-1001` (gabri), na posição zero. As quatro ACEs herdadas originais seguem na mesma ordem: Administradores (`S-1-5-32-544`), SYSTEM (`S-1-5-18`), NetworkService (`S-1-5-20`), gabri. Owner Administradores, grupo gabri e DACL auto-herdada/não protegida permanecem iguais.

Essa ACE é redundante no acesso atual, mas uma concessão explícita tem comportamento futuro diferente da herdada. Não é correto apagá-la da comparação como mera formatação. A comparação nova normaliza aliases para SIDs e compara bytes das ACEs **na ordem original**, máscaras, flags, revisão, owner/grupo e flags do descritor. Não ordena ACEs nem ignora duplicatas. NetworkService mantém FullControl e leitura do diretório; a conta do serviço continua `NT AUTHORITY\NetworkService`.

Limite forense: `$oldSddl` anterior não foi persistido pelo bootstrap; o descritor exato do instante anterior não pode ser reconstruído integralmente. A associação causal da ACE extra com publicação/herança/CREATOR OWNER é hipótese, não conclusão reproduzida no token do agente. Em fixtures com esse modelo de herança, a substituição atômica executada com token não elevado preservou o descritor. O estado divergente foi reproduzido separadamente pela inclusão controlada da mesma ACE explícita redundante, para testar sua rejeição/recuperação. Não afirmar que esse teste provou o mecanismo gerador do incidente.

Os backups privados `.homologacao/bootstrap-*/pg_hba.conf.original` preservam bytes, **não a ACL original**: herdam ACL privada e não têm NetworkService. Nunca são fonte de ACL. A referência exclusiva é `C:\Program Files\PostgreSQL\16\data\pg_hba.conf.backup-20261012-141039`, exigindo hash original e owner/grupo/DACL/ordem/SIDs fixados no código.

## Modos disponíveis

Inspeção padrão e simulação leem identidade física (serviço/conta, datadir, PID da porta e pg_controldata), recibo, hashes, bytes e descritores. Não escrevem arquivos, não fazem reload e não executam SQL por padrão. Falta de SACL legível é reportada como bloqueio, não como SACL ausente/verificada.

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\recover-postgresql-local-hba.ps1' -EvidenceRunId 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -Mode Inspect
```

Simulação completa em console administrativo; `-VerifySqlIdentity` solicita senha somente no prompt oculto do psql e executa SQL READ ONLY, sem salvar a inspeção nem atualizar evidências antigas:

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\recover-postgresql-local-hba.ps1' -EvidenceRunId 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -Mode Simulate -VerifySqlIdentity
```

A verificação SQL exige identidade/paths/versão esperados, dez regras válidas, ausência de banco/roles dedicados, atributos das roles anteriores idênticos e OID/owner/encoding/collation/connlimit/ACL/config dos bancos anteriores iguais ao snapshot do incidente. Não lê tabelas de aplicações e não modifica grants. As variáveis PG herdadas são removidas/restauradas em memória; não se aceitam credenciais em argumentos ou arquivos.

**Comando de execução real para aprovação separada; NÃO executado nesta rodada:**

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\recover-postgresql-local-hba.ps1' -EvidenceRunId 'da2f39c3-ac78-4688-be5c-bd7832f62c41' -Mode Apply -RepairAclOnly -AuthorizedRecovery -VerifySqlIdentity
```

Os três indicadores de Apply são obrigatórios e flags de escrita em Inspect/Simulate são recusadas. Nenhum modo cria banco/roles, altera conteúdo do HBA, faz reload ou chama bootstrap. Apply exige console administrativo e SACL atual legível. Reconhece DACL já corrigida como `already-recovered`, sem escrita de DACL. Caso contrário, só aceita remover **uma ACE explícita exata**, se o resultado coincidir integralmente com a referência. Qualquer diferença adicional bloqueia.

## SACL, operação e interrupção

O componente nativo solicita temporariamente SeSecurityPrivilege apenas para abrir o handle com ACCESS_SYSTEM_SECURITY, restaurando o estado anterior do privilégio. Lê owner/grupo/DACL/SACL por GetSecurityInfo. Falta do privilégio bloqueia Apply; não há fallback de escrita, não se toma ownership e não se concede privilégio ao usuário/serviço. [GetSecurityInfo](https://learn.microsoft.com/en-us/windows/win32/api/aclapi/nf-aclapi-getsecurityinfo).

A única escrita nativa usa SetSecurityInfo com **DACL_SECURITY_INFORMATION (4)**, sem flags/pointers de owner, grupo ou SACL. Conteúdo não é escrito. Um handle do arquivo permanece aberto com compartilhamento somente de leitura, impedindo substituição e escrita de conteúdo; reparse points, diretórios, hardlinks múltiplos e arquivos acima de 1 MiB são recusados. SACL, owner/grupo, ordem/flags das ACEs e conteúdo são conferidos antes/depois. [SetSecurityInfo](https://learn.microsoft.com/en-us/windows/win32/api/aclapi/nf-aclapi-setsecurityinfo).

Antes do reparo real, gerar diretório privado `.homologacao/acl-recovery-UUID` com backup dos bytes publicados e descritor completo (incluindo SACL) em base64/SDDL. Validar a leitura de volta e os hashes. Falha posterior interrompe, preserva evidências e marca tentativa de escrita; não há rollback cego ou continuação do bootstrap. Evitar edição concorrente de ACL por outros administradores: bloqueio de conteúdo não fornece compare-and-swap de ACL contra ferramentas externas.

Alternativa segura quando SACL não é verificável: manter o HBA atual e realizar somente simulação; usar console administrativo com SeSecurityPrivilege para os testes/inspeção. Se a política Windows não conceder esse privilégio, não alterá-la automaticamente: permanecer bloqueado e encaminhar verificação de auditoria ao administrador Windows. Não desabilitar validação ou restaurar ACL privada.

## Testes e limites

Arquivos desta preparação:

| Arquivo | Alteração |
| --- | --- |
| scripts/recover-postgresql-local-hba.ps1 | Novo: modos, guards, preflight e evidências de recuperação |
| scripts/homologacao/hba-recovery.ps1 | Novo: comparação estrutural, hashes, plano e pós-verificação |
| scripts/homologacao/hba-security-native.cs | Novo: handles, leitura de SACL e escrita somente de DACL |
| scripts/homologacao/psql-io.ps1 | Novo: decodificação de stderr UTF-8/Windows-1252 |
| scripts/bootstrap-postgresql-local.ps1 | Modificado: leitura simultânea de pipes e decoder de stderr |
| scripts/test-hba-recovery.ps1 | Novo: contratos, fixtures Windows e dois runtimes |
| docs/recuperacao-acl-postgresql-local-2026-10-12.md | Novo: diagnóstico, comandos, riscos e rollback |
| docs/bootstrap-postgresql-local-2026-10-12.md | Modificado: bootstrap suspenso e estado do incidente atualizado |
| docs/evidencias/acl-recovery-preparation-2026-10-12.json | Novo: resultados efetivos e pendência de auditoria |

Comando de testes isolados nos dois runtimes (nenhuma escrita no PostgreSQL):

```powershell
& 'E:\0. Projetos\NV-Hub\scripts\test-hba-recovery.ps1' -BothRuntimes -RequireAuditTests
```

O teste cria apenas arquivos temporários descartáveis, reproduz o estado divergente, exercita guards de autorização/identidade/recibo/hash, rejeição de outras ACEs/owners/grupos/herança/ordem, prefixo duplicado, idempotência, preservação da SACL e bloqueio de alterações concorrentes. O teste nativo auditado adiciona uma SACL sintética não vazia **somente à fixture** e exige sua preservação no reparo e na segunda execução.

Na preparação inicial, 43 verificações passaram em PowerShell 5.1.26100.9444 e 7.6.5; a primeira instrumentação passou 44. A rodada seguinte passou **45 verificações por runtime** no token do agente, sem SeSecurityPrivilege. Posteriormente, o usuário informou **62 testes administrativos aprovados em cada runtime**, com SACL real preservada após reparo e idempotência, nenhuma propriedade divergente, auditPending=0 e realPostgresqlWrites=0. Isso valida as fixtures; não certifica a leitura da SACL do HBA real. `-RequireAuditTests` continua transformando ausência de privilégio em falha obrigatória.

### Investigação do teste administrativo reportado

O usuário executou `-BothRuntimes -RequireAuditTests` em console administrativo e reportou `Contrato de seguranca falhou`, na antiga função genérica Assert (linha 21), seguido de falha do Windows PowerShell. Esse trecho não identifica qual condição foi falsa. Não é evidência suficiente para atribuir a falha a privilégio, leitura da SACL, preservação de ACL ou incompatibilidade de runtime. O wrapper antigo interrompia no primeiro erro; não há resultado administrativo do PowerShell 7 nessa execução.

As assertions agora possuem códigos distintos e o wrapper executa ambos os runtimes antes de retornar falha global. Não se imprime senha, token, SID, descritor completo ou conteúdo de arquivo. Diagnósticos:

| Saída/código | Interpretação |
| --- | --- |
| PRIVILEGE / securityPrivilegePresent | SeSecurityPrivilege presente ou ausente no token do processo filho real |
| enabledBeforeOpen / enabledAtOpen / enabledAfterOpen | Habilitado para abrir ACCESS_SYSTEM_SECURITY e restaurado ao estado original |
| SACL_PRIVILEGE_UNAVAILABLE / erro 1300 ou 1314 | Privilégio ausente/não atribuível; bloqueio obrigatório |
| FIXTURE_DUPLICATE_NOT_CREATED | A fixture não produziu a ACE redundante prevista; não é conclusão sobre SACL |
| AUDIT_SETUP / requestedAuditAceCount | Quantidade de ACEs de auditoria solicitadas pela preparação da fixture |
| AUDIT_READ / saclPresent / saclAceCount | Leitura nativa da SACL do arquivo temporário após a preparação |
| FIXTURE_SACL_NULL_AFTER_SETACL | A SACL solicitada não foi observada pelo leitor nativo; falha de preparação/leitura a investigar |
| FIXTURE_SACL_EMPTY_AFTER_SETACL | SACL existe, mas não tem ACEs; não prova preservação e reprova o teste |
| ACL_PRECHECK_FAILED / CONTENT_PRECHECK_FAILED | Estado divergiu antes do reparo; nenhuma escrita permitida |
| ACL_POSTCHECK_FAILED / fields | Diferença específica de OWNER, GROUP, flags, DACL/ordem/SIDs/máscaras ou SACL após o reparo |
| CONTENT_POSTCHECK_FAILED | Conteúdo da fixture mudou após o reparo; falha obrigatória |

O componente nativo consulta TokenPrivileges via GetTokenInformation, sem inferir privilégio apenas pela associação a Administradores. Confere o bit ENABLED depois de AdjustTokenPrivileges e antes de CreateFile; confirma restauração após abrir o handle. Pelo contrato Windows, o privilégio precisa estar habilitado na abertura com ACCESS_SYSTEM_SECURITY; depois pode ser restaurado, mantendo o direito já concedido ao handle. [Microsoft: SACL Access Right](https://learn.microsoft.com/en-us/windows/win32/secauthz/sacl-access-right).

Naquela etapa, foi solicitado repetir o teste isolado com diagnósticos para localizar o contrato administrativo. O resultado posterior e sua correção estão documentados abaixo. Se o privilégio estiver indisponível mesmo em console elevado, manter somente Inspect/Simulate; um administrador Windows com a atribuição existente pode executar o teste. Não conceder privilégios, alterar política, ignorar SACL ou executar recuperação automaticamente.

### Falha identificada: NATIVE_RECOVERY_STATE nos dois runtimes

O retorno administrativo seguinte informou `ASSERT NATIVE_RECOVERY_STATE` em 5.1 e 7, privilégio presente, SACL real com uma ACE lida antes do reparo. Essa assertion vinha **depois** de `Invoke-NvHubLockedAclRepair` retornar: os pós-checks estritos de descritor completo e SHA-256 haviam passado. O status distinto de `acl-recovered` só pode ser `already-recovered` nesse código. Portanto, o plano já reconhecia a DACL corrigida; a assertion não demonstra perda de SACL, falha de privilégio ou divergência entre runtimes.

A preparação antiga criava `FileSecurity` apenas com Audit e o entregava a **Set-Acl**. O provider recria o descritor com `AccessControlSections.All`, incluindo a DACL sem ACEs explícitas desse objeto. Ao persistir, o Windows recompõe as ACEs herdadas do diretório e a ACE explícita sintética desaparece **antes da recuperação**. Isso explica o plano `already-recovered`. [Código oficial do provider PowerShell](https://raw.githubusercontent.com/PowerShell/PowerShell/master/src/System.Management.Automation/namespaces/FileSystemSecurity.cs).

Distinção de evidências: o estado `already-recovered` é determinado pelo código e pelo ponto de falha reportado. A atribuição ao Set-Acl é suportada pelo código do provider e pela única operação de preparação entre os planos. A reprodução positiva direta no Windows elevado deve ser confirmada pela nova linha `LEGACY_SETUP`: `planBefore=remove-single-explicit-duplicate`, `planAfter=already-recovered`, diferença de DACL, `recoveryWrites=0`. No token não elevado, a tentativa isolada dessa operação falhou com `PrivilegeNotHeldException` e manteve a ACE; isso não reproduz a execução administrativa nem valida o caminho positivo.

A correção é **na preparação do teste**, não uma flexibilização do reparo: chamada .NET direta `File.SetAccessControl` (5.1) ou `FileSystemAclExtensions.SetAccessControl` (7), com apenas Audit marcado como modificado. A implementação .NET persiste somente as seções modificadas, ao contrário da reconstrução do provider. [Código oficial .NET](https://raw.githubusercontent.com/dotnet/runtime/main/src/libraries/System.IO.FileSystem.AccessControl/src/System/Security/AccessControl/FileSystemSecurity.cs). A reprodução antiga usa outro arquivo temporário e nunca é aplicada à fixture que será reparada.

Antes do reparo, o teste exige que a criação de auditoria preserve conteúdo, hash, owner, grupo, DACL, herança e flags não relacionadas à SACL; exige SACL real não vazia e plano `remove-single-explicit-duplicate`. Depois, emite `VERIFY` com booleans separados para **content, sha256, owner, group, dacl, sacl, daclInheritance, saclInheritance, descriptorFlags**, mais `divergentProperties`, sem imprimir SIDs, bytes ou descritores. Cada propriedade possui assertion própria. A DACL desejada é comparada com a referência; SACL/owner/grupo são preservados. O teste exige exatamente uma escrita DACL e zero escritas adicionais na passagem idempotente, validando novamente SACL não vazia e todas as propriedades.

`PRIVILEGE` passou a registrar o bit ENABLED imediatamente nas chamadas GetSecurityInfo e SetSecurityInfo, além da abertura do handle, e contadores de leituras/escritas. `securityPrivilegeEnabledNow=false` após a abertura é esperado quando o estado original foi restaurado. A SACL é lida pelo handle já aberto com ACCESS_SYSTEM_SECURITY; a escrita do reparo usa WRITE_DAC e somente DACL_SECURITY_INFORMATION, sem modificar SACL. Não é necessário manter SeSecurityPrivilege habilitado para escrever a DACL. Falha de leitura continua sendo fatal; SACL ilegível/vazia nunca aprova esse roundtrip.

Não há substituição de arquivo durante a recuperação: SetSecurityInfo altera somente DACL no handle fixado. File.Replace ocorre antes, em uma reprodução separada de publicação; testes de bloqueio de substituição concorrente permanecem. A origem da ACE extra do incidente original continua sem prova causal e não deve ser confundida com esta falha de preparação do teste.

Na rodada de correção, o componente nativo recebeu apenas instrumentação; máscaras, guards e API de escrita permaneceram iguais. Scripts de identidade, recuperação real, bootstrap e rollback não foram alterados. Hash e owner/grupo/DACL do HBA real permanecem iguais. A validação administrativa corrigida foi posteriormente informada como aprovada pelo usuário (62 testes em cada runtime). A recuperação real continua sem autorização; a [revisão final](revisao-final-recuperacao-hba-2026-10-12.md) distingue esses testes da simulação administrativa do HBA real.

Regressão: 59 cenários de segurança da aplicação, 52 guards gerais + 39 guards locais, 23 contratos JSON de inspeção, 11 fixtures HBA e teste File.Replace em temporários passaram. Nenhuma integração com escrita foi executada.

stderr do psql passou a ser consumido em bytes: UTF-8 estrito, com fallback Windows-1252 para mensagens nativas. stdout JSON permanece UTF-8 estrito, sem aceitar formatação visual. Os dois pipes são consumidos simultaneamente nos probes. Não registrar mensagens brutas nem credenciais; um erro de decode não equivale a rejeição HBA.

## Rollback: ACL separado de conteúdo

**Reversão da ACL:** exige nova autorização e confirmação do run de recuperação. Revalidar instância, hash publicado e descritor pós-reparo; ler o snapshot completo anterior salvo em recovery.json. Confirmar SACL/owner/grupo ainda iguais e ausência de alterações concorrentes. Restaurar apenas a DACL anterior usando o mesmo mecanismo DACL-only, preservando conteúdo e SACL; verificar descritor e hash após. Isso recoloca a ACE redundante anterior, sem retirar regras de isolamento. Não copiar ACL de backup privado, não modificar diretório/conta do serviço e não restaurar SACL desconhecida.

**Reversão de conteúdo HBA:** é outra operação, não implementada nem autorizada pelo comando de recuperação de ACL. Antes de remover as quatro regras, autenticar inspeção de banco/roles/LOGIN/consumidores e preservar o isolamento se houver roles dedicadas. Validar backup original e hash atual; executar publicação atômica no mesmo volume somente com uma implementação previamente testada que preserve descritor completo. Validar parser nativo, novas conexões e reload se explicitamente autorizado. Não usar WriteAllText, sobrescrita direta ou restauração de ACL privada no HBA real. Se houver divergência, parar e revisar manualmente.

O bootstrap continua separado e não deve ser repetido agora: seu validador de HBA original rejeita um prefixo já publicado. Recuperar ACL não autoriza criar objetos nem contornar essa proteção.
