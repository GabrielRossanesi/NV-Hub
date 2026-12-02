# Validação autenticada em produção — 2 de dezembro de 2026

Ambiente: https://hub.nvcore.com.br, Opera no Windows, sessão inicialmente de Operador NV Hub, promovida depois a Administrador da plataforma por autorização expressa do titular, com MFA concluído pelo usuário. As verificações mobile usam emulação de largura pelo DevTools; não representam teste em aparelho físico.

## Perfil em 360 px

O formulário de perfil criava rolagem horizontal da página. A grade móvel usava dimensionamento automático, permitindo que a largura intrínseca dos controles ampliasse a coluna.

Correção publicada no commit `696708d`: coluna `minmax(0, 1fr)`, filhos com largura mínima zero e campo de arquivo limitado à largura disponível. O layout de duas colunas a partir de 768 px foi mantido.

Conferência na produção corrigida: campos de perfil, arquivo, preferências, formulário de senha e identificação da sessão cabem em 360 px. A barra de abas conserva sua própria rolagem horizontal para alcançar todas as opções. Em 1024 px, perfil e preferências mantêm a composição de duas colunas.

## Painel administrativo

| Verificação | Resultado observado |
| --- | --- |
| Visão SaaS em desktop e mobile | 3 empresas, 2 ativas, 7 identidades e 6 vínculos ativos; dados renderizados |
| Armazenamento | Ausência de medição explicitada, sem números inventados |
| Empresas em desktop e mobile | Listagem, estados ativa/arquivada e ações correspondentes renderizados |
| Busca de empresa sem correspondência | Estado vazio correto; limpar filtros restaurou as 3 empresas |
| Cadastro de empresa em mobile | Formulário adaptado, salvar vazio desabilitado; fechado sem salvar |
| Usuários em mobile | 7 identidades; busca da conta atual retornou 1 resultado |
| Ficha da própria identidade | Consulta de vínculo, acesso efetivo e origem; controles de alteração desabilitados |
| Fechar ficha | Escape funcionou |
| Equipe em 1440 e 390 px | Escopo da empresa atual, listagem e formulário renderizados; formulário fechado sem criar acesso |
| Matriz com operador | Link omitido e acesso direto a `/admin/permissoes` retornou página 403 |
| Menu mobile e conta | Gaveta abriu, navegação fechou a gaveta e menu da conta exibiu seus destinos |
| Suporte do operador | Entrada explícita na empresa, aviso persistente de somente leitura e consulta da equipe |
| Sair do suporte | Retornou à Visão SaaS e restaurou NV Hub Admin; aviso removido |

## Minha conta

| Verificação | Resultado observado |
| --- | --- |
| Perfil, Segurança, Preferências e Atividade | Abas abriram em desktop e mobile |
| Dados pessoais | E-mail somente leitura; salvar e cancelar desabilitados sem rascunho |
| Descarte de perfil | Nome temporário digitado sem salvar; cancelar restaurou o nome original |
| Estado de MFA | Configurado e sessão verificada |
| Sessões | Sessão atual exibida; encerrar outras desabilitado quando não havia outras sessões |
| Atividade | Eventos reais de início da configuração do autenticador e verificação MFA concluída |
| Rascunho de preferências | Alterar seleção habilitou salvar/cancelar; cancelar restaurou Escuro e desabilitou ambos |
| Teclado das abas | End, Home e seta direita ativaram as abas correspondentes e atualizaram o hash |
| Larguras verificadas | 1440, 1024, 390 e 360 px; a cobertura de cada superfície está descrita acima |

## Gestão de equipe durante suporte somente leitura

A inspeção encontrou a ação Adicionar usuário ainda visível em `/equipe` durante suporte do operador. A revisão do código confirmou que `requireTeam` não aplicava o limite de escrita desse contexto.

Os commits `b757856` e `c76d735` bloqueiam criação e alteração de equipe no servidor para o operador em suporte da empresa de destino, informam o modo somente leitura ao componente e ocultam a ação de cadastro. O indicador utiliza o papel confirmado no banco pelo validador administrativo, mesmo quando a sessão básica do Auth não inclui esse campo. A ficha mantém os controles desabilitados nesse modo. A gestão administrativa fora do suporte e a autorização do administrador da plataforma foram preservadas.

Não foram realizadas gravações de acesso em registros reais para reproduzir o problema. Os testes usam os módulos reais com I/O substituído: criação e alteração são recusadas antes de qualquer escrita; a saída do suporte restaura a autorização administrativa anterior. Naquela etapa, 96 cenários foram aprovados; a versão com notificações acrescentou dois cenários de preferências, totalizando 98. Build otimizado com Webpack e TypeScript aprovado; lint sem erros, com dois avisos preexistentes.

Conferência visual concluída no domínio oficial após publicação: em 390 e 1440 px, `/equipe` manteve o aviso Somente leitura e deixou de apresentar Adicionar usuário. A consulta continuou disponível. Ao sair, o sistema voltou à Visão SaaS, restaurou NV Hub Admin e removeu o aviso.

Deployment do código validado: `dpl_J4dgDXdG7xg6PGZKkEm3GKQnNBrP`, pronto em produção, com a correção de perfil e os ajustes de suporte. A conferência do Supabase manteve 7 usuários, 3 empresas, 7 vínculos, 2 clientes e 55 publicações. Não havia sessão em suporte ao final da conferência de contagens; a saída do último reteste também foi confirmada pela interface.

## Toasts em desktop e mobile — concluído

Código publicado no commit `245a52b`, deployment `dpl_BqUoeTAUym5rshHGVuxsvnT3jGdc`, confirmado como Ready e associado ao domínio oficial. A implementação segue o coordenador de notificações do NV Med, preservando os tokens do NV Hub.

| Verificação | Resultado observado |
| --- | --- |
| Gravação em desktop | “Salvando…” seguido de “Preferências salvas.”; perfil também mostrou “Perfil atualizado.” |
| Sucesso mobile | Transição de “Salvando…” para “Preferências salvas.” observada em 360 px, nos temas escuro e claro |
| Erro mobile | Perfil carregado antes de uma alteração em outra aba recusou a versão antiga em 360 px, com orientação para recarregar |
| Erro desktop | A mesma proteção foi conferida em 1440 px; mensagem pública legível, sem React 441 |
| Encerramento do indicador | O indicador deixou de existir após sucesso e após conflito; nenhum indicador persistente ficou na tela |
| Dispensa manual | O botão de fechar removeu o toast de erro, preservando a orientação junto ao formulário |
| Responsividade | Avisos couberam no viewport em 360 px e não ampliaram a largura da página |

O conflito foi criado apenas com alterações temporárias autorizadas no nome da própria conta, em duas abas da mesma sessão. As duas tentativas desatualizadas foram recusadas e não geraram atualização do perfil. Nenhuma conta ou vínculo adicional foi criado.

A captura inicial dos sucessos mobile ocorreu depois de os avisos temporários já terem expirado. Uma última troca de tema e sua restauração permitiram observar a transição completa, sem modificar a duração dos avisos.

## Preferência Visão SaaS — concluído

O administrador salvou tema Do sistema, sidebar Expandida, densidade Confortável e página inicial Visão SaaS. O tema do sistema acompanhou o modo escuro do computador; a sidebar expandiu. Depois de recarregar, os quatro valores permaneceram salvos. Abrir `/inicio` redirecionou para `/admin` e renderizou os indicadores reais em desktop.

Em 390 px, as preferências foram salvas novamente com Escuro, Recolhida, Compacta e Visão SaaS. A navegação completa por `/inicio` também terminou em `/admin`. O painel manteve 3 empresas, 2 ativas, 7 identidades e 6 vínculos ativos. A matriz `/admin/permissoes` foi acessada como administrador; a validação negativa anterior com operador permanece documentada acima. A matriz teve conferência positiva em desktop e em 390 px durante esta sequência de validação.

A correção usa o papel confirmado no banco para autorizar o destino administrativo, mesmo se a sessão básica do Auth omitir esse campo. MFA e bloqueios de conta continuam obrigatórios. Perfil e preferências retornam erros esperados de forma estruturada, tornando o conflito compreensível em produção.

## Restauração e conferência do Supabase — concluído

A referência foi capturada novamente antes dos testes, pois o titular havia atualizado seu nome e suas preferências depois da primeira rodada. A restauração preservou essas escolhas recentes, em vez de sobrescrevê-las pelos valores antigos.

Valores finais conferidos na interface após recarga e diretamente no banco:

- Nome: Gabriel Rossanesi.
- Preferências: tema Claro, sidebar Recolhida, densidade Compacta e página inicial Tarefas.
- Telefone e foto: idênticos à referência; foto comparada por hash.
- Papel: `platform_admin`, conforme promoção expressamente solicitada e auditada. Não foi rebaixado ao papel anterior.
- MFA configurado e sessão verificada; contexto de suporte a Morales Soluções preservado como encontrado nesta retomada.
- Contagens: 7 usuários, 3 empresas, 7 vínculos, 2 clientes e 55 publicações, sem alterações.
- Migrations: 11 registradas e nenhuma pendente.

Nesta retomada, foram registrados cinco eventos `PREFERENCES_UPDATED` e dois `PROFILE_UPDATED`. A versão do perfil foi de 4 para 6, exatamente pelas duas gravações válidas do nome. As duas tentativas em conflito não acrescentaram eventos nem versões. A atividade pessoal exibiu as gravações e a promoção autorizada; os eventos legítimos foram preservados.

Depois de restaurar a página inicial, `/inicio` voltou a redirecionar para `/tarefas`. A aba desktop foi recarregada e deixada nas preferências restauradas, sem rascunho pendente. As referências e comparações detalhadas ficam em `.homologacao`, excluída do Git e do deploy.

## Verificações automatizadas e publicação

A versão publicada passou em 98 cenários de segurança e 7 cenários do coordenador de notificações, incluindo cancelamento de indicador rápido, remoção de indicador já visível após sucesso/erro, deduplicação, limite de avisos e limpeza de escopos de diálogo. Esses testes substituem I/O e não gravam no banco. O build otimizado com Webpack e TypeScript passou localmente; o deployment com Turbopack e TypeScript também foi concluído. O lint terminou sem erros, com dois avisos preexistentes em scripts de homologação.

Esta retomada não exigiu nova alteração no código do aplicativo nem nova migration. O registro final atualiza a documentação com a validação autenticada concluída.

## Limites de cobertura

As pendências solicitadas de promoção, validação positiva da matriz, nome, preferências, temas, redirecionamento e toasts foram concluídas. Mobile representa emulação de viewport no Opera, e não teste em aparelho físico ou com teclado virtual de celular.

A primeira sequência limitou as gravações ao nome e às preferências da própria conta. Posteriormente, o usuário autorizou cadastro de empresas e usuários e arquivamento/restauração com dados sintéticos em produção; essa rodada está detalhada abaixo. Alteração de acesso em vínculos reais, troca de senha e revogação de sessões reais continuam fora da execução no navegador. Testes automatizados e inspeção de formulários não equivalem a exercitar todos esses outros fluxos em produção.

O iframe da barra da Vercel foi bloqueado pela CSP. O conteúdo do NV Hub permaneceu utilizável e a CSP foi preservada. Não foram criadas empresas, usuários ou vínculos de teste no banco de produção.

## Cadastro de empresas em produção — concluído com dados sintéticos

Autorização adicional do titular: testar cadastro de empresas e usuários, arquivamento e restauração em produção, preservar os registros reais e limpar os testes ao final. A validação ocorreu em 2 de dezembro de 2026, na versão `6bfcc0d` publicada no domínio oficial, com a sessão administrativa já verificada por MFA.

Foi criada pela interface desktop a empresa `QA NV Hub Cadastro a7f3`, identificador `qa-nvhub-20261202-a7f3`, plano Pro, com responsável fictício e um proprietário inicial. Os e-mails dos testes usaram exclusivamente o domínio reservado `example.invalid`. O cadastro persistiu após recarga completa e apareceu como Ativa, com um vínculo. O formulário inicialmente manteve Salvar desabilitado enquanto faltavam os dados obrigatórios.

A consulta ao Supabase confirmou a empresa, a configuração de módulos, a identidade do proprietário, seu vínculo `owner` restrito à empresa sintética e uma conta de credencial com hash. A troca de senha ficou obrigatória no primeiro acesso. Nenhuma identidade recebeu papel de plataforma. Não houve envio de e-mail ou uso de dados de contato reais.

## Cadastro de usuários em produção — concluído com dados sintéticos

Na interface emulada de 360 px, foi criado `QA Usuário a7f3`, papel Membro, exclusivamente na empresa de teste. A empresa foi selecionada e conferida antes de salvar. O formulário coube no modal mobile; o cadastro exibiu confirmação e persistiu após recarga.

A listagem filtrada da empresa passou de uma para duas identidades. O banco confirmou exatamente dois usuários novos e dois vínculos no tenant sintético, uma credencial com hash por identidade e troca de senha inicial obrigatória para ambas. Não foram criados operadores nem vínculos em empresas reais. Não foi realizado login com as identidades sintéticas; a obrigatoriedade da troca foi conferida pelo estado persistido, sem afirmar uma validação de seu fluxo de autenticação.

## Arquivamento e restauração em produção — concluído

| Verificação | Resultado observado |
| --- | --- |
| Isolamento do alvo | Busca exata exibiu somente a empresa sintética antes de qualquer ação |
| Arquivamento em 360 px | Confirmar desabilitado sem o nome exato e também com texto incorreto; habilitado com o nome correto |
| Resultado do arquivamento | Mensagem Empresa arquivada, estado Arquivada e ação Restaurar; Visualizar operação removida |
| Usuários durante o arquivamento | Proprietário e membro permaneceram cadastrados, com seus vínculos exibidos como Indisponível |
| Persistência do arquivamento | Banco com `isActive=false`, data e executor do arquivo preenchidos; estado também carregado em outra aba |
| Restauração em desktop | Confirmação pelo nome exato; mensagem Empresa restaurada; estado Ativa após recarga |
| Usuários após restaurar | Mesmas duas identidades e vínculos, novamente exibidos como Ativo |
| Preservação dos dados sintéticos | Plano, configuração de módulos, IDs, papéis, estado dos vínculos e hashes das credenciais idênticos antes, durante e depois do arquivo |
| Auditoria | `ORGANIZATION_CREATED`, `ORGANIZATION_USER_CREATED`, `ORGANIZATION_ARCHIVED` e `ORGANIZATION_RESTORED`, com o executor administrativo real |

A indisponibilidade foi observada nas listagens e no estado persistido da empresa. Não foi simulado um login de usuário do tenant arquivado. Também não foram criados clientes, tarefas ou publicações dentro do tenant sintético.

## Limpeza e preservação dos registros reais — concluído

Antes dos testes, foram capturados IDs e fingerprints SHA-256 de 335 registros preexistentes em 13 modelos: empresas, módulos, usuários, credenciais, vínculos, clientes, tarefas, observações de tarefas, publicações, convites, fatores MFA, eventos pessoais e auditoria. Nenhuma senha, sessão ou conteúdo real foi incluído no relatório; os fingerprints e IDs de controle ficam em `.homologacao`, excluída do Git e do deploy.

A limpeza usou uma transação serializável com IDs registrados e conferências do slug, nome, e-mails fictícios, data de criação, ausência de papel de plataforma e exclusividade dos vínculos. Também confirmou ausência de sessões, fatores MFA, convites e dados operacionais sintéticos. Foram excluídos somente a empresa de teste e suas duas identidades, com remoção relacionada da configuração de módulos, dos dois vínculos e das duas credenciais. Uma conta com vínculo remanescente em outra empresa impediria a conclusão da limpeza.

| Entidade | Antes | Durante o teste | Ao final |
| --- | ---: | ---: | ---: |
| Empresas | 3 | 4 | 3 |
| Configurações de módulos | 3 | 4 | 3 |
| Usuários | 7 | 9 | 7 |
| Credenciais | 7 | 9 | 7 |
| Vínculos | 7 | 9 | 7 |
| Clientes | 2 | 2 | 2 |
| Publicações | 55 | 55 | 55 |
| Fatores MFA | 1 | 1 | 1 |

A verificação final, às 15:04:37 no fuso de São Paulo, confirmou:

- Os 335 registros preexistentes mantiveram os mesmos fingerprints e nenhum foi removido.
- Todas as contagens funcionais voltaram à referência, sem empresa, usuário, credencial ou vínculo de teste remanescente.
- Sessões, MFA e contexto de suporte do administrador ficaram idênticos à referência; nome e preferências da conta também foram preservados.
- As buscas na interface retornaram zero para a empresa e para as identidades sintéticas. Limpar os filtros mostrou as 3 empresas e 7 identidades originais.
- As abas voltaram às rotas anteriores: preferências da conta em desktop e Tarefas na aba emulada, sem rascunhos ou filtros de teste.

A trilha legítima das ações foi preservada: quatro novos registros de auditoria e um evento pessoal `TEAM_ACCESS_CREATED` do administrador. Assim, a auditoria passou de 229 para 233 registros e os eventos pessoais de 21 para 22; esse histórico não representa cadastro de teste pendente.

Os quatro fluxos solicitados passaram sem exigir alteração no código ou migration. A cobertura mobile usa emulação de viewport no Opera, e não aparelho físico. Esta rodada não valida cadastro de operadores de plataforma, alteração de permissões em vínculos reais, troca de senha ou revogação de sessões reais.
