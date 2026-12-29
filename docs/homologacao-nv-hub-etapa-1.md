# Homologação do NV Hub · Etapa 1

**B01–B04 passaram na homologação nativa do commit [fdd5a9c](https://github.com/GabrielRossanesi/NV-Hub/commit/fdd5a9c11f38a892e6e7380e8115365f927ba825).** A suíte passou em 33 de 33 grupos de ações, incluindo 22 disputas, além das verificações SQL com as 22 migrations e o legado fictício. O resultado vale para a branch `test/homologacao-etapa-1`. Produção continua sem autorização de release.

## Evidência de execução

| Revisão e job | Banco e ações | Resultado |
| --- | --- | --- |
| [9336d57 · execução inicial](https://github.com/GabrielRossanesi/NV-Hub/actions/runs/52606279839/job/162784709455) | PostgreSQL 17 novo, 22 migrations, 18 barreiras | SQL aprovado e 24/28 grupos aprovados. Quatro falhas reproduzidas em B04. |
| [fdd5a9c · correção](https://github.com/GabrielRossanesi/NV-Hub/actions/runs/52606926944/job/162786939861) | PostgreSQL 17 novo, 22 migrations, 22 barreiras | SQL aprovado e 33/33 grupos aprovados. Encerramento dos contêineres confirmado. |

Nos dois jobs, a instalação Linux, a geração do Prisma Client, a preparação do banco e as verificações do legado passaram. No segundo, a aprovação simultânea usou processos 368 e 369 com transações 928 e 927. As mudanças de contexto usaram os processos 368 e 367. Os identificadores são locais a cada execução. Foram avaliados o estado final, o histórico e os eventos após o término das operações. Os cenários negativos provocam recusas e erros de gravação de propósito.

### B04 · diagnóstico e correção

A primeira rodada confirmou a janela entre a leitura da autorização e a escrita. A troca da empresa A para B, o rebaixamento do papel, o fim do suporte e o arquivamento do cliente, quando confirmados nesse intervalo, permitiram **uma tarefa em A e um evento por caso**. Não houve transferência para B. As mesmas mudanças antes do início da transação já eram recusadas.

[Correção de contexto](../lib/write-context.ts) — a operação conserva a checagem inicial. Depois da ação e de sua auditoria, ainda dentro de SERIALIZABLE, uma consulta parametrizada solicita FOR SHARE na sessão, usuário, empresa, vínculo aplicável e cliente quando indicado. Se a linha mudou desde a leitura, o [PostgreSQL recusa o bloqueio sobre a versão antiga](https://www.postgresql.org/docs/17/explicit-locking.html). Se o bloqueio vier primeiro, a atualização concorrente aguarda o fim da transação. Falha na conferência reverte a operação, inclusive o evento. A transação não reverte a revogação já confirmada por outra conexão.

As ações internas de tarefa, cliente, publicação e preparação de mídia que usavam a conferência inicial adotam o mesmo caminho. O laboratório concede UPDATE somente na coluna de data de atualização de quatro tabelas de autorização para permitir o bloqueio, dentro dos privilégios já previstos no [script de runtime](../scripts/security-runtime-grants.sql). Nenhum grant real nem migration do produto foi alterado. Verificar os grants efetivos e a contenção no ambiente autorizado antes de liberar.

| Mudança confirmada por outra conexão | Antes do BEGIN | Antes de criar a tarefa | Depois da auditoria e antes da confirmação |
| --- | --- | --- | --- |
| Empresa ativa | Recusada | Revertida | Revertida |
| Papel reduzido para leitura | Recusada | Revertida | Revertida |
| Suporte encerrado | Recusada | Revertida | Revertida |
| Cliente arquivado | Recusada | Revertida | Revertida |

Nos 12 casos a tentativa terminou sem tarefa em qualquer empresa e sem evento adicional. Um controle com cliente ativo, sessão válida e papel autorizado gravou a tarefa somente em A e um evento. A disputa tardia foi exercitada diretamente na criação de tarefas. O compartilhamento da proteção não substitui simular todas as demais operações no navegador.

## Isolamento e custo

- A branch partiu de `main` em `6d2ee06`. A candidata usa os manifests e o lockfile da implementação local. Não inclui registros de clientes, capturas locais, arquivos .env do ambiente, material de marketing ou dados de produção na preparação do laboratório.
- O [gatilho de push](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#push) foi limitado à branch autorizada. O [vercel.json](../vercel.json) contém apenas uma restrição adicional, [git.deploymentEnabled](https://vercel.com/docs/project-configuration/git-configuration) em false para essa branch. Não incorporar essa configuração ou o workflow de homologação em uma release automaticamente.
- O repositório foi verificado como público. A [política de cobrança do GitHub](https://docs.github.com/en/billing/concepts/product-billing/github-actions) isenta a computação do runner padrão usado. Sem compra de minutos, runner ampliado, upload de artefatos ou cache persistente. Não houve consulta à fatura. A restrição a repositório público também está no job.
- Nenhum merge, deploy, acesso ao Supabase, instalação local de infraestrutura ou migration real. Todo SQL de teste ocorreu em bancos sintéticos e descartáveis. Escopo restrito a B01–B04.

## Ambiente de teste

[Workflow da branch de homologação](../.github/workflows/homologacao-etapa-1.yml) baseado no [guia oficial de serviços PostgreSQL no GitHub Actions](https://docs.github.com/en/actions/tutorials/use-containerized-services/create-postgresql-service-containers). Um job por vez, `ubuntu-24.04`, limite de 15 minutos, `contents: read`, checkout fixado por SHA, sem persistir credenciais. Restrito ao repositório público identificado. O token efêmero de checkout não é repassado ao contêiner de testes.

- **Stack** — Node 24 em Debian Bookworm, Next 16.5.1, React 19.3.1, TypeScript 5.9.3 e Prisma 6.19.3. O lockfile inclui pacotes Linux x64. A preparação usa `npm ci --ignore-scripts --no-audit --no-fund` e geração explícita do Prisma Client. Somente manifests e schema seguem para a instalação. Nenhum arquivo .env é copiado. Downloads de imagens, pacotes e motores Prisma dependem da rede do runner. A instalação pelo lockfile e a geração do cliente Prisma foram concluídas no Linux. As tags de imagem podem receber atualizações.
- **Banco novo** — `postgres:17-bookworm`, versão principal alinhada ao laboratório PGlite 17.5 da etapa anterior. A versão do ambiente real não foi consultada. Credenciais fictícias, autenticação SCRAM, dados em tmpfs de 768 MiB, socket por execução e tentativa, sem publicar porta. O job verifica saúde com `pg_isready`, nome, versão, conexão por socket e ausência de tabelas de aplicação. O encerramento do contêiner elimina os dados em memória. O volume do socket pertence à VM descartável.
- **Isolamento** — a rede do serviço é desconectada antes do SQL. A aplicação de teste roda com [rede Docker desabilitada](https://docs.docker.com/engine/network/drivers/none/), usuário sem privilégios, sem capabilities, diretório somente leitura, sem integrações e com fetch bloqueado. A conexão Prisma usa [socket Unix](https://www.prisma.io/docs/orm/v6/overview/databases/postgresql), sem URL de banco recebida do projeto. Não há passo de Vercel nem uso de secrets de produção.
- **SQL** — [preparação](../scripts/etapa1/prepare.sql), 21 migrations anteriores, [legado](../scripts/etapa1/legacy.sql), migration 22 e [verificações](../scripts/etapa1/verify.sql). A contagem e o último nome são obrigatórios. O job usa psql com interrupção no primeiro erro. Valida o SQL em banco vazio, sem ensaiar metadados de `_prisma_migrations`, divergências de schema ou o comando de release do Prisma. Os scripts SQL pertencem exclusivamente ao laboratório.
- **Aplicação** — [executor](../scripts/etapa1/runner.mjs), [instrumentação](../scripts/etapa1/actions.mjs) e [casos](../scripts/etapa1/cases.mjs). Carregam as ações TypeScript da cópia em teste. Identidades fictícias lidas das sessões do laboratório, headers e revalidação do Next adaptados. Persistência, regras de domínio, permissões e repetição de transações vêm do código local. Não exercita login Better Auth, MFA real, navegador, chamadas HTTP ou serviços externos.
- **Resultado** — resumo em `GITHUB_STEP_SUMMARY` com SHA, status e casos. Logs distinguem barreiras, sucessos e falhas. Uma barreira atingida não aprova o caso. Conferir a linha final do cenário e o estado do job. Falha de preparação pode deixar apenas o diagnóstico do passo. Não incluir dados reais em fixtures ou logs.


## O que foi executado localmente

| Verificação | Resultado na versão final dos scripts |
| --- | --- |
| Validação estática | YAML lido com js-yaml, gatilho de push exclusivo da branch, permissão, ausência de porta e timeout conferidos. Os quatro blocos de shell passaram em `bash -n`. `node --check` e ESLint passaram nos módulos novos. TypeScript passou com `tsc --noEmit --incremental false`. |
| Instrumentação local | Com dublês, a barreira liberou os dois modos de ordem e recusou o mesmo PID. O executor recusou modo nativo neste Windows e URL externa fornecida ao modo em memória. |
| `node scripts/etapa1/runner.mjs --pglite` | 22 migrations e verificações SQL aprovadas. Passaram 10 grupos de ações compartilhados e 1 grupo adicional com `SET ROLE`. Essa execução local exclui as disputas com conexões independentes. |
| `node scripts/test-security.mjs` | 143 cenários de fixtures aprovados, sem banco. |
| `node scripts/test-portal.mjs` | Políticas, escopo, leads e aprovação passaram com fixtures. |
| `node scripts/test-publication-storage.mjs` | Passaram SQL, RLS, permissões, limites binários, deduplicação por empresa e referências no laboratório PGlite. |

Usados módulos já presentes e PGlite em memória com porta de loopback aleatória. Para reprodução local, o processo isolado usa `NVHUB_PORTAL_TEST_LIBS` apontando para o diretório node_modules do cache que já contém PGlite e seu adaptador de socket. Não carregar ambiente da aplicação. A suíte local usa uma única instância e operações sequenciais, inclusive a mudança de contexto antes do início da transação. Ela não valida bloqueios, conflitos reais de serialização ou corridas entre backends.

### Matriz de cobertura

| Entrega | Exercitado localmente | Exercitado no PostgreSQL nativo |
| --- | --- | --- |
| B01 | Reenvio da mesma decisão pelo portal e pelo link após ignorar a primeira resposta, uma decisão e um evento. Tela antiga após edição da legenda. Troca só de responsável em item aprovado. | 6 disputas. Duas aprovações públicas iguais, portal aprovando contra ajuste público, aprovação contra edição e contra renovação nas duas ordens de commit. Conferir resultado, revisão, token, legenda, referências de mídia e contagem de histórico e eventos conforme o caso. |
| B02 | Comentários, ajustes, autor, anonimato, revisão, renovação, arquivar e restaurar publicação e cliente, link anterior recusado, histórico filtrado inclusive entre clientes distintos da mesma empresa. Falha de auditoria reverte gravação. | 1 disputa adicional de decisão com arquivamento do cliente. Verificar revogação mesmo após restauração e ausência de decisão ou evento indevido. Também conferir histórico nas disputas B01. |
| B03 | Edição válida, rejeição da versão antiga, conclusão, reabertura, campos preservados, `completedAt`, sequência de eventos e rollback. | 3 disputas na mesma versão. Edições divergentes, conclusão e reabertura precisam produzir um vencedor, um conflito, um incremento por transição, dados íntegros e evento consistente. |
| B04 | Empresa errada em publicação e tarefa, perfil de leitura, troca da empresa ativa e redução de papel antes do BEGIN, suporte ativo com marca na auditoria e suporte encerrado. | 12 intercalações. Troca de empresa, redução de papel, encerramento do suporte e arquivo do cliente, cada qual antes do BEGIN, após a revalidação antes da criação e após inserir tarefa e evento antes do commit. Exigir recusa, zero tarefas em qualquer empresa e nenhum evento adicional. |

A suíte ampliada tem **33 grupos de ações** (10 compartilhados, 1 controle positivo nativo com cliente ativo e 22 disputas), além do SQL. O grupo extra de simulação de papel é só do PGlite. No nativo as próprias ações usam duas instâncias Prisma de runtime, sem superusuário nem bypass de RLS e com uma conexão cada. Uma terceira conexão administra fixtures, leituras de conferência e mudanças de contexto. Ações de revogação B04 usam SQL transacional via Prisma para determinar exatamente quando a mudança fica confirmada.

### Como interpretar as disputas

- O teste intercepta a primeira mutação relevante depois das leituras. Exige PIDs e IDs de transação diferentes e isolamento `SERIALIZABLE` nas duas transações. Libera ambas ou espera o primeiro commit conforme o caso. Em B04 antes do BEGIN, há somente a identificação da conexão usada pelo pool unitário do escritor e o PID conferido contra a outra conexão. Ainda não existe transação do escritor nesse ponto. Uma barreira tem limite de 3,8 segundos. Se expirar, investigar latência ou ponto de interceptação e repetir antes de qualquer conclusão.
- [Transações da aplicação](../lib/transaction.ts) repetem apenas P2034, até três tentativas totais. A barreira de primeira passagem permite novas leituras nas repetições. A [decisão](../lib/publication-approval.ts) combina revisão, escopo, estado pendente, escrita condicional e índice parcial. Reenvio terminal idêntico não deve duplicar auditoria. Comentários independentes não têm a mesma chave de idempotência. As [tarefas](../app/tarefas/actions.ts) condicionam a escrita à empresa e à versão e gravam auditoria na transação.

## Revisão da migration 20261229163000

[SQL revisado](../prisma/migrations/20261229163000_review_and_task_integrity/migration.sql) e [schema Prisma](../prisma/schema.prisma). **Compatível com as fixtures em PostgreSQL 17 nativo. Restam as verificações de privilégios reais, escala e janela de aplicação.** Nenhuma alteração foi feita no SQL original.

| Tema | Constatação e limite |
| --- | --- |
| Legado | A migration usa BEGIN/COMMIT. A tarefa concluída manteve data e recebeu versão 0. Publicações recebem revisão 1 para o estado no corte. A fixture ativa manteve status, comentário e token. O cliente já arquivado teve a credencial da publicação invalidada. |
| Histórico | Dois clientes em empresas distintas, três eventos de auditoria de entrada, inclusive um de empresa divergente. Permaneceram os três logs e foram criadas três linhas históricas esperadas, uma do portal com autoria, uma pública sem identidade ou cliente inferidos e um texto residual sem data nem autor. O evento incompatível não foi copiado. O texto já representado não duplicou. Revisões antigas ficaram nulas. Não há reconstrução de versões de mídia, legenda ou comentários já perdidos. Um mesmo texto recuperado de fontes sem cliente comprovável pode aparecer em contextos distintos. |
| Chaves e índices | FK composta publicação/empresa testada contra vínculo cruzado. Exclusão física da publicação apaga o histórico por cascata. Arquivo lógico o preserva. Cliente e autor são referências históricas sem FK própria no histórico, portanto a aplicação deve validar o escopo na origem. O índice de leitura cobre empresa, publicação, cliente e data. Medir paginação sem cliente, ordenação por data e desempate por ID em volume representativo. |
| Restrições | O índice parcial recusou dois resultados terminais na mesma publicação e revisão conhecida. Permite comentários e revisões desconhecidas. Há checks de canal, decisão e anonimato público. Não garantem positividade, correspondência com o conteúdo histórico ou preenchimento de revisão em toda nova escrita. Preservar as validações das ações. |
| Revogação | No corte, clientes já arquivados recebem marcador inválido nas publicações. Em novos arquivamentos, o gatilho após atualização de status ou data revoga em conjunto, atualiza o instante e incrementa a revisão das pendentes ainda não revogadas. Restaurar o cliente não reativa o token. A função usa SECURITY INVOKER e requer acesso do escritor às publicações. Verificar todos os papéis que arquivam, inclusive processos antigos. |
| Permissões e RLS | RLS habilitada, privilégios de PUBLIC e papéis de API removidos. O SQL só configura os papéis de runtime existentes ao aplicar. O papel sintético recebeu SELECT e INSERT no histórico, sem UPDATE, DELETE ou TRUNCATE. As políticas de runtime usam condições verdadeiras, portanto a separação por empresa e cliente depende dos filtros das ações. Conferir herança, proprietário, grants efetivos e BYPASSRLS do ambiente autorizado antes de liberar. Os grants explícitos do laboratório para tabelas de base são apenas preparação de teste. |
| Atomicidade | No laboratório, um gatilho adicional falha ao inserir a auditoria de dois IDs fictícios. Uma sequência independente do rollback confirmou que as duas gravações atingiram o gatilho. Publicação e tarefa permaneceram iguais aos originais, sem decisão nem logs órfãos. A sequência e esse gatilho não pertencem à migration do produto. |
| Bloqueios | As alterações de tabela podem obter ACCESS EXCLUSIVE e reter bloqueios até o commit. Os defaults constantes reduzem o risco de reescrita integral. Leitura de audit_log, busca de textos com NOT EXISTS, construção/manutenção dos índices, FK, instalação do gatilho e atualização de tokens podem prolongar a janela e gerar WAL. O conjunto pequeno não estima duração, espaço ou contenção. Medir em cópia sintética dimensionada, verificar transações longas e planejar limites de espera e de execução antes do corte. |
| Versões da aplicação | O schema declara as colunas e a relação usadas pelas ações. O índice parcial, os checks, a política e os gatilhos exigem o SQL versionado. Um cliente novo antes do schema pode falhar. Escritores antigos depois do corte podem ignorar versões ou deixar lacunas no histórico. Paralisar gravações incompatíveis, incluindo jobs, até liberar o conjunto consistente. |

**Recuperação planejada.** Antes de qualquer mudança real, exigir backup ou ponto de recuperação verificado por restauração isolada, inventário de versões e contagens, plano de parada dos escritores e responsável pelo retorno. Em falha antes do commit, confirmar o rollback e verificar o registro de migrations antes de nova tentativa. Depois do commit, suspender escritas, preservar eventos e revogações posteriores e preferir correção incremental compatível. Se for preciso restaurar, ensaiar em destino separado, reconciliar alterações posteriores, reaplicar revogações e verificar permissões, contagens e tokens antes da troca. Evitar apagar a tabela ou voltar isoladamente para escritores antigos. Recuperação e tempos não foram ensaiados em banco nativo.

## Regra de aprovação

**Recomendação para decisão do proprietário — invalidar quando mudar o que o cliente avaliou ou quem pode aprovar.** A [ação de edição](../app/publicacoes/actions.ts) faz o incremento em todo salvamento, limpa o comentário corrente e substitui o token válido. Uma publicação aprovada ou com ajustes volta a aguardar aprovação. No teste local, alterar apenas o responsável interno manteve os campos de apresentação iguais, mas levou a revisão de 1 para 2, trocou o link e retirou a aprovação. A decisão anterior permaneceu no histórico. A regra atual foi mantida.

| Alteração | Recomendação |
| --- | --- |
| Substituir, incluir ou retirar mídia, trocar formato ou tipo da peça | Nova revisão. Comparar identidade estável e conteúdo dos ativos. Se uma URL externa puder mudar sem controle de versão, a mesma URL não prova conteúdo idêntico. |
| Legenda, inclusive links, marcações ou quebras visíveis | Nova revisão quando mudar o texto apresentado. Evitar normalizações que escondam diferenças visíveis. |
| Ordem das peças e capa | Nova revisão mesmo quando os arquivos forem os mesmos. Comparar posições. |
| Canais e plataforma | Nova revisão ao mudar destino, canal principal ou apresentação relevante. Ignorar uma simples reordenação técnica apenas se o resultado visível e o destino forem idênticos. |
| Data de publicação, identificação exibida ou demais condições submetidas | Nova revisão. A data e os canais aparecem na [aprovação pelo portal](../app/portal/portal-social-view.tsx) e na [página pública](../app/publicacao/%5Bid%5D/aprovacao/page.tsx). |
| Cliente ou organização | Bloquear associações cruzadas. Para mudança de cliente autorizada, revogar acesso anterior, separar o histórico e exigir nova aprovação. |
| Responsável interno, metadados operacionais sem efeito externo ou salvar sem alteração | Preservar revisão, decisão, comentários e validade original do link. Manter a checagem de versão da edição e auditar alterações administrativas efetivas. |

Se aprovada a mudança, comparar no servidor, dentro da transação, os valores efetivos antes e depois de resolver cliente, peças ordenadas, legenda, tipo, canais, plataforma e data. Manter controle de edição concorrente independente da revisão de aprovação. Tratar renovação explícita, expiração, arquivamento e restauração como operações de acesso com regras próprias. Nunca recuperar um link revogado por equivalência de conteúdo. Antes de alterar o comportamento, definir se renovar deve abrir uma nova rodada de decisão e testar as combinações pública e autenticada, inclusive telas antigas.

## Pendências para uma futura liberação de produção

- [ ] Confirmar a política de aprovação. Se houver mudança, atualizar os testes de caracterização, cobrir alterações visíveis e administrativas e repetir a homologação.
- [ ] Validar a versão alvo do PostgreSQL, grants e políticas equivalentes, volume e bloqueios, caminho de release do Prisma, backup e recuperação ensaiada. Confirmar coordenação de escritores e rollback seguro.
- [ ] Validar build, tipos, lint e regressões da candidata de produção, incluindo portal, link público, mídia, tarefas e multiempresa. Registrar evidências, responsáveis, janela e verificações pós-publicação.
- [ ] Obter autorização explícita para migration real e deploy. Nenhuma dessas ações está autorizada por este documento.
