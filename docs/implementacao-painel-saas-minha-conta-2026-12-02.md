# Administração SaaS e Minha conta — NV Hub

Entrega de código em 2 de dezembro de 2026, baseada nos dois relatórios fornecidos. As alterações anteriores do checkout foram preservadas. A entrega inicial foi local; depois, o usuário autorizou aplicação no Supabase, commit, push e deploy de todas as alterações. O registro da publicação está ao final deste documento.

## Administração SaaS

- `/admin`: totais de empresas, identidades únicas e vínculos ativos, recorte de empresas suspensas/arquivadas/sem equipe e atualização sob demanda. Os vínculos ativos exigem conta, vínculo e empresa ativos. Não utiliza cobranças operacionais como receita de assinatura. Armazenamento informa a ausência de medição na infraestrutura atual.
- `/empresas`: toolbar de busca e filtros, cadastro e edição, plano e módulos, proprietário inicial com troca obrigatória de senha, acesso à equipe, suporte, arquivamento e restauração. Os dados cadastrais adicionais usam o campo `metadata` existente. Arquivar bloqueia o acesso e preserva dados e vínculos. A organização raiz mantém a proteção existente.
- `/admin/usuarios`: identidades distintas de vínculos, filtros por empresa, papel, situação e tipo de equipe. A ficha oferece acesso efetivo, origem, motivo e histórico das alterações, delegação administrada pela plataforma, desativação e remoção de vínculo, com versão para detectar concorrência. Uma identidade existente recebe apenas o vínculo; sua senha é preservada.
- `/equipe`: consulta e gestão no escopo da empresa autorizada. Proprietário e administrador respeitam hierarquia, ações próprias, delegações explícitas e bloqueios definidos pelo SaaS. Remoção de vínculo fica na plataforma; a gestão local pode desativá-lo. Criar ou elevar um acesso exige delegação de todas as ações efetivamente concedidas.
- `/admin/permissoes`: matriz dos papéis existentes, gerada pelo mesmo catálogo usado nas verificações. A consulta desta matriz é reservada a `platform_admin`.
- Contas de operador podem ser cadastradas, desativadas e reativadas pelo administrador da plataforma. Desativar revoga as sessões e bloqueia criação de novas sessões. A própria conta e contas `platform_admin` são protegidas. Recuperação de contas privilegiadas e redefinição de credencial de operador sem vínculo seguem procedimento administrativo, sem endpoint genérico de promoção ou exclusão permanente.

O catálogo de módulos/ações está em `lib/access-policy.ts`. Não foram criados cargos adicionais. Consultar é dependência de gerenciar, vínculo e empresa devem estar ativos, e a funcionalidade deve estar disponível. Exceções não liberam módulos ainda sem persistência. A marca NV Hub, o dourado, os tokens e os componentes compartilhados foram mantidos.

## Suporte e workspace

A entrada no suporte é explícita, validada no servidor e auditada. `operator` consulta; `platform_admin` consulta e grava. O administrador autenticado permanece sendo o executor real. A organização ativa sozinha não concede suporte.

O aviso persistente identifica empresa, operador e escopo. Sair restaura um vínculo anterior válido ou limpa a seleção, removendo a autorização temporária. Trocas de workspace usam ação auditada e navegação completa para descartar os estados do contexto anterior. Endpoints genéricos de organização do Better Auth permanecem bloqueados, incluindo `set-active`, para não contornar este fluxo.

## Cabeçalho e Minha conta

O cabeçalho mantém três regiões: workspace, atalhos da operação e tema/avatar. Os atalhos reutilizam o catálogo da sidebar, respeitam módulos e permissões e marcam rotas filhas. Container queries usam duas linhas entre 40 e 57 rem; abaixo de 40 rem, os destinos ficam na gaveta móvel. O mesmo `AccountMenu` atende cabeçalho e sidebar, com nome, e-mail, foto/iniciais, Minha conta e saída com prevenção de repetição e tratamento de erro.

`/perfil` é autenticada e independente da existência de vínculo operacional válido. As abas possuem hashes, teclado (setas, Home e End), `tablist`, `tab` e `tabpanel`. Rascunhos de perfil e preferências são preservados na troca de abas; há aviso antes de sair por links ou descarregar a página com alterações pendentes.

- **Perfil:** nome, telefone e foto, e-mail somente leitura, papel de plataforma e vínculos reais. Gravações usam o ID da sessão e uma versão. Fotos JPG/PNG/WebP de até 256 KB são decodificadas, limitadas em pixels, normalizadas para WebP de até 256 px e têm metadados removidos. A imagem normalizada é armazenada no campo pessoal existente; não foi presumido serviço de Storage.
- **Segurança:** configuração TOTP e confirmação, códigos de recuperação apresentados durante configuração, distinção entre MFA configurado e sessão verificada, alteração de senha pelo Better Auth, listagem sem tokens de sessão e encerramento das outras sessões com confirmação. A desativação do MFA privilegiado permanece bloqueada. As proteções de senha inicial e MFA existentes são preservadas.
- **Preferências:** claro, escuro ou sistema, sidebar expandida/recolhida, densidade das listas e página inicial autorizada, persistidos na conta. Os controles globais usam a mesma fonte. Até a primeira preferência salva, são preservados os estados locais anteriores de tema/sidebar. `/inicio` resolve a página inicial após login com fallback autorizado.
- **Atividade:** eventos do próprio usuário, paginação por cursor restrito à identidade e estados de carregamento, vazio e falha. A retenção atual é enquanto a conta existir, sem expurgo automático por prazo. Eventos de perfil/preferência são transacionais; os eventos de Auth são registrados no servidor após sucesso e falhas de registro são sinalizadas no log do servidor. Não há preenchimento retrospectivo de eventos.

## Banco e ativação

Migration nova: `prisma/migrations/20261202160000_saas_account/migration.sql`.

Ela adiciona dados pessoais, preferências e versão, estado de conta, contexto de suporte, estado/versão/exceções/bloqueios/delegações do vínculo, detalhes de auditoria e tabela de eventos pessoais. Mantém as tabelas operacionais existentes. A tabela nova recebe RLS, bloqueio das roles de API e concessões limitadas de leitura/inserção aos runtimes conhecidos, seguindo o modelo já existente. `scripts/security-runtime-grants.sql` inclui esta tabela.

Antes de ativar a versão, conferir o banco de destino e o histórico real de migrations, incluindo as pendências anteriores do checkout, testar em banco isolado e só então preparar a promoção. Não executar um lote indiscriminado de migrations pendentes no banco real. Esta migration depende do schema anterior, inclusive dos campos de MFA e `metadata`.

## Verificação

| Verificação | Resultado |
| --- | --- |
| Build otimizado com Webpack | Passou com TypeScript e geração das rotas após os ajustes finais |
| Lint | Sem erros; dois avisos em scripts preexistentes |
| Segurança com I/O substituído | 94 cenários passaram, sem banco ou rede |
| Fotos reais geradas em memória | 7 casos passaram com o decoder Sharp |
| Hooks de Auth e APIError instalado | 8 cenários passaram com banco substituído, sem rede |
| Planner | Passou |
| Validação estática de integração | 27 módulos; não comprova execução contra banco |
| HTTP local sem sessão | 7 rotas retornaram 307 para login |
| Schema Prisma | Validado com URLs sintéticas, sem conexão |
| Migrations no Supabase | Três aplicadas; 11 registradas; diff Prisma sem diferenças na conferência posterior |
| Integração com banco real | Perfil, permissões, evento e auditoria exercitados em transação revertida; nenhum registro sintético remanescente |
| Fluxos completos no navegador autenticado | Validação com operador e administrador, nome/preferências temporários e restauração concluída; ver relatório autenticado abaixo |
| Inspeção visual, temas e teclado em 1440/1024/390/360 | Larguras, teclado, temas aplicados, gravações e restauração conferidos posteriormente; cobertura detalhada no relatório autenticado |

O build padrão com Turbopack falhou dentro da sandbox ao iniciar um processo auxiliar. O build com Webpack passou fora da sandbox. O acesso HTTP local também precisou de execução fora da sandbox. A primeira tentativa no navegador integrado expirou; a evidência visual autenticada foi obtida posteriormente no Opera e está no relatório vinculado abaixo.

Referências oficiais consultadas, além dos guias locais da versão instalada: [Better Auth 2FA](https://better-auth.com/docs/plugins/2fa), [sessões](https://better-auth.com/docs/concepts/session-management) e [senha](https://better-auth.com/docs/authentication/email-password). O comportamento foi conferido também em `node_modules/better-auth/dist`, versão 1.7.29, e nos guias de Server Actions e rotas do Next instalado.

## Registro da publicação autorizada

Em 2 de dezembro de 2026, as migrations `20261008120000_external_audit_actor`, `20261202120000_security_hardening` e `20261202160000_saas_account` foram ensaiadas com rollback e aplicadas no Supabase configurado para o NV Hub. Um backup privado foi criado antes da aplicação em `backups/nvhub-pre-release-20261202.dump`, excluído do Git e do deploy.

A verificação posterior confirmou o schema Prisma sem diferenças, as 11 migrations concluídas e a preservação das contagens: 7 usuários, 3 empresas, 7 vínculos, 2 clientes, 55 publicações e 221 registros de auditoria. Os estados e comentários das publicações foram preservados; a migration de segurança revogou os links de aprovação anteriores conforme previsto.

A conexão de runtime existente foi validada contra o banco real. Uma transação sintética exercitou perfil, preferências, permissões, eventos e auditoria e foi revertida integralmente. A conferência encontrou 17 tabelas com RLS e nenhum grant nas tabelas verificadas do aplicativo para `anon`, `authenticated` ou `service_role`.

As variáveis de produção da Vercel foram atualizadas para o Supabase verificado e o domínio `https://hub.nvcore.com.br`. O segredo Better Auth existente foi preservado. Um novo login dedicado de runtime não foi criado: a revisão automática rejeitou essa mudança de acesso como fora da autorização de migration/deploy. A conexão existente com papel `postgres` foi mantida; o login restrito continua sendo uma melhoria separada.

O lote incorpora os commits existentes da main remota, preserva a documentação anterior e exclui credenciais, backups e evidências privadas. O build com Webpack e TypeScript e as suítes de segurança, fotos, hooks de Auth e planner passaram após a integração. O limite de uso interrompeu a primeira tentativa antes do push e do deploy; a retomada parte do commit local já conferido.

Na retomada, o commit da implementação e o registro da migration foram enviados à `main` (commit `d153540`). A Vercel concluiu o build com Turbopack e TypeScript e publicou o deployment `dpl_EEsuVFBE522Hdd7JhiiL5gy6KbeK` em `https://hub.nvcore.com.br` e `https://nvhub.vercel.app`.

No domínio de produção, `/` e `/login` responderam 200, sete rotas internas redirecionaram para o login, `/api/auth/get-session` respondeu 200 com sessão nula sem cookies e 12 arquivos estáticos responderam com sucesso. O Supabase foi reconferido: as 11 migrations e as contagens permaneceram corretas. As suítes passaram novamente: 94 cenários de segurança, 7 casos de foto, 8 casos dos hooks de Auth e planner.

Limites daquela conferência de publicação: o navegador local estava indisponível, impedindo a inspeção visual autenticada naquele momento. Um teste de login sintético em produção foi rejeitado pela revisão automática por gerar estado de autenticação e não foi executado. Na etapa posterior, o usuário concluiu o MFA e autorizou a validação visual. Os resultados, correções e pendências atuais estão em [Validação autenticada em produção](validacao-autenticada-producao-2026-12-02.md).

A sequência autenticada foi concluída após a promoção autorizada do titular: matriz positiva, alterações temporárias de nome e preferências com restauração exata conferida no Supabase, temas, entrada pela Visão SaaS e toasts de sucesso/erro em desktop e mobile. O commit `245a52b` adiciona as notificações e corrige a autorização da página inicial administrativa. As contagens e as 11 migrations permaneceram corretas. Os limites da cobertura estão explicitados no relatório autenticado.
