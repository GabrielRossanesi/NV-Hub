# Google Agenda individual · B16

A conexão pertence à pessoa autenticada. Cada empresa tem suas próprias seleções. Exige vínculo ativo, plano Pro ou Enterprise (recurso `integrations` do plano), Tarefas habilitado e acesso de leitura. Exige `tasks.write` para ações de escrita e `publications.read` para espelhar publicações. Não habilita outros módulos de integração, nem aceita simulação de suporte.

## Preparar uma conta de teste

1. No [Google Cloud Console](https://console.cloud.google.com/), use um projeto Google Cloud exclusivo para o Calendar, separado do login, Ads e Drive. Mantenha a camada Standard e o faturamento desligado. Ative **APIs e serviços → Biblioteca → Google Calendar API → Ativar**.
2. Em **Google Auth Platform → Branding**, informe o nome do produto, suporte, contatos e domínios autorizados. Em **Audience**, escolha **External** para o SaaS, mantenha **Testing** e adicione somente e-mails de testadores expressamente autorizados. Use contas sintéticas, com duas agendas de teste, uma delas somente leitura.
3. Em **Data Access**, adicione os escopos da tabela. Crie em **Clients → Create client → Web application** um cliente por ambiente. Cadastre exatamente o URI de redirecionamento do ambiente, sem barra final. O fluxo é de servidor.
4. Defina as variáveis abaixo em armazenamento de segredos do servidor. Para desenvolvimento use `.env.local` ignorado pelo Git. Não use prefixo `NEXT_PUBLIC_`, não envie credenciais para o laboratório e não grave query strings do callback ou cabeçalhos de notificação em logs. Reinicie o servidor depois de configurar as variáveis.
5. Aplique `20270102090000_google_calendar` apenas em banco de testes isolado, com o runtime já provisionado. O SQL cria políticas para os papéis de runtime existentes. Em produção, exija autorização própria, backup recuperável e pré-validação dos grants. Não use a URL de migrations na aplicação.
6. Em **Minha conta → Integrações**, conecte a conta de teste, escolha as agendas visíveis e salve. Autorize edição no Google, marque **Editar** nas agendas de destino e defina a padrão. Faça o mesmo para espelhos se desejar. Em outra empresa, sincronize e escolha as agendas independentemente.

| Ambiente | GOOGLE_CALENDAR_ORIGIN | URI de redirecionamento OAuth |
| --- | --- | --- |
| Local | `http://localhost:3000` | `http://localhost:3000/api/calendar/callback` |
| Produção futura | `https://hub.nvcore.com.br` | `https://hub.nvcore.com.br/api/calendar/callback` |

Para homologação externa use um host HTTPS estável previamente autorizado, com o mesmo caminho e a origem exata usada pelo Better Auth. O servidor não toma o host de retorno de um parâmetro do navegador.

| Variável do servidor | Valor |
| --- | --- |
| `GOOGLE_CALENDAR_CLIENT_ID` e `GOOGLE_CALENDAR_CLIENT_SECRET` | ID e segredo do cliente Web dedicado |
| `GOOGLE_CALENDAR_KEY` | Chave independente de 32 bytes em 64 hexadecimais. Gere localmente com `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` em console privado. Guarde uma cópia em cofre. Não troque sem recriptografar ou desconectar primeiro. |
| `GOOGLE_CALENDAR_ORIGIN` | Origem da tabela, sem barra final |
| `GOOGLE_CALENDAR_PUSH` | `0` por padrão. Só use `1` com domínio HTTPS configurado para receber notificações. |
| `CRON_SECRET` | Segredo forte já utilizado pelo cron da Vercel, como Bearer. Nunca usar o segredo OAuth. |

## Consentimento e operação pública

| Quando | Escopos solicitados |
| --- | --- |
| Conectar | `openid`, `email`, `https://www.googleapis.com/auth/calendar.calendarlist.readonly` e `https://www.googleapis.com/auth/calendar.events.readonly` |
| Autorizar edição | `https://www.googleapis.com/auth/calendar.events` |
| Autorizar agenda dedicada | `https://www.googleapis.com/auth/calendar.app.created` |

O servidor usa [OAuth para aplicações Web](https://developers.google.com/identity/protocols/oauth2/web-server), consentimento incremental, acesso offline, PKCE S256 e state de uso único vinculado à sessão e à empresa por dez minutos. Confere o e-mail verificado e o identificador da conta. Reconectar exige a mesma identidade. Desconectar revoga o grant do aplicativo e remove a conexão, preferências, cache e vínculos em todas as empresas. Se o Google não confirmar a revogação, remova o acesso também em [Conexões da Conta Google](https://myaccount.google.com/connections). Eventos externos e tarefas continuam existindo.

Antes de abrir ao público, confira a classificação dos [escopos](https://developers.google.com/workspace/calendar/api/auth) no Console. Para escopos sensíveis, prepare verificação de marca e domínio, página pública, política de privacidade, termos, justificativa de cada acesso e vídeo do fluxo, incluindo desconexão e exclusão de dados. Envie pelo Verification Center e aguarde aprovação ou enquadramento em exceção documentada. A aprovação da Google não está incluída na homologação do software. Consulte [verificação de escopos sensíveis](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification).

A [cota publicada do Calendar](https://developers.google.com/workspace/calendar/api/guides/quotas) indica 10.000 requisições/minuto por projeto e 600/minuto por usuário por projeto, em janela móvel. Confira limites específicos do projeto no Console. O Standard não exige contratação. Não migre para Scaled. Limites operacionais também podem restringir gravações em uma agenda. A implementação trata 403 por cota, 429 e falhas transitórias com espera exponencial, variação aleatória e limite de tentativas. Calendar não usa MCP neste fluxo.

## Dados e sincronização

- `calendar_account` guarda o grant individual e a tentativa OAuth com AES-256-GCM e contexto de usuário. `calendar_space` guarda configurações, cursores, canais e referências cifrados por empresa e pessoa. `calendar_event` é o cache privado de ocorrências, com título, datas e dados de visualização sob RLS. `calendar_job` contém somente identidade da fila e data de execução. A aplicação define o contexto PostgreSQL localmente na transação. A remoção do vínculo elimina o cache daquele workspace em cascata. Não há acesso pelas roles da Data API.
- A conexão usa trava transacional por pessoa, inclusive no refresh. Cada execução verifica sessão quando interativa, vínculo, recursos e permissões. O cron e o webhook validam o vínculo sem depender de sessão aberta. A página usa apenas o cache da pessoa e da empresa e pagina por dia no PostgreSQL. Horários usam o fuso do evento ou da agenda. Datas civis não mudam de dia. Eventos de dia inteiro têm fim exclusivo no Google e último dia inclusivo na tela.
- A [sincronização incremental](https://developers.google.com/workspace/calendar/api/guides/sync) expande ocorrências com `singleEvents` e inclui cancelamentos. Primeira leitura de 180 dias passados e 400 futuros. Renova a janela após 14 dias. Respostas com 410 invalidam o cache da agenda. Percorre páginas de até 250 eventos e guarda o cursor após seis páginas para continuar. Alterações em uma ocorrência preservam a série. Convites, eventos com convidados e tipos especiais ficam somente leitura. A [criação de eventos](https://developers.google.com/workspace/calendar/api/guides/create-events) usa ID determinístico por intenção, visibilidade privada e `sendUpdates=none`. As permissões do proprietário da agenda no Google continuam válidas.
- Todos os detalhes são pessoais no Planner. O compartilhamento disponível é criar explicitamente uma tarefa de equipe com título escolhido e a data. Não são copiados descrição, convidados nem links da reunião. Abra o original para convidar pessoas ou editar a série inteira.
- Uma agenda secundária **NV Hub** por empresa usa um marcador opaco na descrição para recuperação. Mantenha esse marcador. Só são exportados prazos, títulos genéricos e links autenticados, nunca legendas ou comentários. Não há publicação em redes. O ciclo de espelhos processa até 30 itens por passagem. Conclusão, arquivamento ou perda de atribuição retiram a cópia quando a opção continua ligada. A exclusão externa não apaga nem conclui o original. Desativar um espelho mantém cópias existentes no Google. Antes de reconectar após desconexão definitiva, confira as cópias antigas.
- ETags e `If-Match` protegem a edição. Em conflito, conserve o rascunho, sincronize e compare com o original no Google antes de refazer a edição. No espelhamento, mudanças divergentes aguardam confirmação para usar as datas do NV Hub. A única alteração automática aceita no NV Hub é um novo dia inteiro de tarefa atribuída com opção de alteração de prazo ativa, acesso de escrita e versão ainda igual. A atualização é condicional e auditada.
- Para [notificações push](https://developers.google.com/workspace/calendar/api/guides/push), configure `POST /api/calendar/push` em origem HTTPS com certificado válido e disponibilize o endpoint ao Google. O aplicativo registra o canal por agenda, solicita sete dias e considera a expiração devolvida. Substitui o canal quando restam menos de dois dias e tenta encerrar o anterior. Valida token cifrado, ID, recurso, validade e número da mensagem. A mensagem inicial não grava nada. Outras mensagens válidas apenas solicitam releitura autenticada. Após desconectar, avisos remanescentes não encontram vínculo e o canal expira.
- Na [Vercel Hobby](https://vercel.com/docs/cron-jobs/usage-and-pricing), o cron `GET /api/cron/calendar` roda diariamente na janela das 10h UTC, sem garantia do minuto. Fila ordenada por prazo, lote de até 30 vínculos, início de novas operações limitado aos primeiros 23 segundos. Pendências passam ao próximo ciclo. Webhooks podem se perder. A sincronização não é garantida em tempo real. Use **Sincronizar agora** para antecipar ou continuar lotes, inclusive após mudanças internas. Acompanhe volume, atrasos e cotas antes de ampliar a base.

## Aceite

A suíte de integração usa apenas dados sintéticos. O workflow `homologacao-etapa-5.yml` e o bloqueio de preview da branch são temporários. Preserve a entrada de cron ao preparar uma futura release. O teste de navegador requer build isolado, `NVHUB_PORTAL_TEST_LIBS` com PGlite e socket, `NVHUB_BROWSER_LIBS` com Playwright Core e `NVHUB_BROWSER` apontando para o Edge. Execute `node scripts/etapa5-browser.mjs . ../perf/Etapa5` na árvore sem segredos.

Ainda é necessário executar OAuth com duas contas de teste autorizadas, confirmar as permissões efetivamente concedidas, criar, editar e cancelar nos dois sentidos, mover uma exceção recorrente, testar agenda somente leitura, conferir um espelho de cada tipo e revogar o consentimento. Para push, valide em host HTTPS de teste o recebimento e a renovação antes do uso público. Não use calendários pessoais.
