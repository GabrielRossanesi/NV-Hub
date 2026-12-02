# Validação autenticada em produção — 2 de dezembro de 2026

Ambiente: https://hub.nvcore.com.br, Opera no Windows, sessão de Operador NV Hub com MFA concluído pelo usuário. As verificações mobile usam emulação de largura pelo DevTools; não representam teste em aparelho físico.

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

Não foram realizadas gravações de acesso em registros reais para reproduzir o problema. Os testes usam os módulos reais com I/O substituído: criação e alteração são recusadas antes de qualquer escrita; a saída do suporte restaura a autorização administrativa anterior. Total: 96 cenários aprovados. Build otimizado com Webpack e TypeScript aprovado; lint sem erros, com dois avisos preexistentes.

Conferência visual concluída no domínio oficial após publicação: em 390 e 1440 px, `/equipe` manteve o aviso Somente leitura e deixou de apresentar Adicionar usuário. A consulta continuou disponível. Ao sair, o sistema voltou à Visão SaaS, restaurou NV Hub Admin e removeu o aviso.

Deployment do código validado: `dpl_J4dgDXdG7xg6PGZKkEm3GKQnNBrP`, pronto em produção, com a correção de perfil e os ajustes de suporte. A conferência do Supabase manteve 7 usuários, 3 empresas, 7 vínculos, 2 clientes e 55 publicações. Não havia sessão em suporte ao final da conferência de contagens; a saída do último reteste também foi confirmada pela interface.

## Limites e pendências explícitas

- A consulta somente leitura ao Supabase confirmou seis contas sem papel de plataforma e uma `operator`; nenhuma `platform_admin`. A validação positiva da matriz depende de autorização específica para promover uma conta existente, seguida do login/MFA pelo usuário quando necessário.
- Gravação temporária de nome e preferências, restauração dos valores e conferência dos eventos dependem da resposta ao pedido específico de autorização. Os rascunhos não foram salvos.
- Temas claro/sistema aplicados e persistência após recarga ainda não foram exercitados nesta sessão.
- Cadastro de contas, concessão/revogação de acesso, arquivamento/restauração de empresas, troca de senha e revogação de sessões reais não foram executados no navegador. Formulários e proteções de consulta foram conferidos; os testes automatizados não substituem uma validação completa desses fluxos em produção.
- O iframe da barra da Vercel foi bloqueado pela CSP. O conteúdo do NV Hub permaneceu utilizável; a CSP foi preservada.

Não foram criadas empresas, usuários ou vínculos de teste no banco de produção. A entrada e a saída legítimas do suporte geram seus eventos de auditoria previstos.
