# Controle de Publicações do NV Hub

## Auditoria inicial

O editor concentrava todos os campos em uma coluna de cerca de 512 px, iniciava com uma URL de exemplo e aplicava 500 KB ao arquivo selecionado. O navegador convertia o upload em Base64 e a publicação mantinha a imagem em dois campos. O card cortava o criativo com `object-cover` e mostrava o texto alternativo em inglês se a imagem externa falhasse. O carrossel dependia de URLs. YouTube Shorts e X apareciam no editor, mas a lista de canais aceitos pelo servidor não os incluía.

O planner recebia os dados do mesmo módulo. Aprovação pública, portal autenticado e portal por link possuíam regras próprias de acesso e liam as referências antigas. O projeto usava Next.js 16.4.6, Prisma e PostgreSQL no Supabase. A inspeção do schema encontrou nome do cliente, contato e empresa. A marca do portal pertence à organização, e o cadastro de cliente não fornece logotipo nem identificadores de redes sociais.

## Painel e editor

- Painel com pesquisa, responsável, visões salvas, contadores por status e preferência local de grade ou lista. Os primeiros 24 resultados são exibidos com carregamento incremental dos demais.
- Cards com criativo proporcional, canais, data, responsável, status, ações de aprovação e opções contextuais. O visualizador navega pelos itens do carrossel e carrega o vídeo sob demanda. A interface exibe um indicador de vídeo quando a origem não fornece uma capa cadastrada.
- Editor compartilhado com largura máxima de 1.152 px, duas colunas em telas largas, cabeçalho e ações persistentes e rolagem interna. A prévia acompanha cliente, rede, mídia, legenda e ordem do carrossel. O avatar usa as iniciais quando o cadastro não fornece uma imagem.
- Upload por seleção ou drag and drop. O editor mostra tamanho de entrada, saída, redução e posição em relação ao limite. As mídias podem ser selecionadas, movidas, removidas e substituídas pelo teclado. Escape e o botão de fechar confirmam o descarte quando há alterações.

## Pipeline e armazenamento

| Configuração | Upload local | Captura de URL |
| --- | --- | --- |
| Entrada | PNG, JPEG e WebP estáticos de até 20 MiB | HTTP/HTTPS com PNG, JPEG ou WebP estáticos de até 20 MiB |
| Maior lado inicial | 1.920 px | 1.080 px |
| Qualidade inicial | 85 | 80 |
| Piso de qualidade | 70 | 70 |
| Piso de resolução para redução | Até 960 px | Até 720 px |
| Tamanho de referência | Até 512.000 bytes | Até 256.000 bytes como meta e 512.000 bytes como teto |
| Limites de decodificação | 40 megapixels e 12.000 px por lado | 40 megapixels e 12.000 px por lado |

O Web Worker valida o cabeçalho antes de decodificar, aplica a orientação e produz WebP com proporção e alfa preservados. O navegador envia somente o arquivo otimizado para o servidor. O servidor valida contêiner, dimensões e decodificação do resultado. A captura externa passa pelo download controlado e pelo Sharp. O limite histórico de 500 KB corresponde a 512.000 bytes, ou 500 KiB. Cada mídia é enviada isoladamente, dentro do limite padrão de 1 MB das Server Actions e do limite de função documentado da Vercel. [Limites das funções da Vercel](https://vercel.com/docs/functions/limitations)

O PostgreSQL armazena o WebP em `publication_asset`, com SHA-256 e chave composta por empresa. `publication_media` guarda posição, origem, nome e tamanho de entrada, e aponta para os bytes e dimensões. Uma captura externa preserva a URL original nos campos legados e grava uma miniatura privada para painel, planner, aprovação e portal. Um upload usa o mesmo WebP para painel e aprovação. Origem e arquivo de aprovação continuam identificáveis para futura integração de publicação.

Os preparos temporários têm titular e validade de 24 horas. A gravação vincula e consome os preparos na mesma transação da publicação. Substituições preservam o criativo anterior até a conclusão dessa transação. A exclusão de um objeto com referência ativa é impedida pelo banco, inclusive para publicações arquivadas e preparos válidos.

O painel deixa de enviar Base64 no payload React e solicita cada mídia armazenada pela rota protegida. A interface prioriza as primeiras duas capas, usa lazy loading nas demais e monta o vídeo somente em prévias e visualizadores. A rota interna revalida permissões e ETag. A listagem aplica filtros sobre os metadados carregados. O carregamento incremental da tela não pagina a consulta SQL.

## Segurança

- O capturador valida protocolo, credenciais na URL e porta. Resolve os endereços IPv4 e IPv6, bloqueia redes locais, privadas e reservadas e fixa um endereço validado na conexão, preservando a verificação TLS do hostname.
- Cada um dos até três redirecionamentos passa novamente pelas mesmas verificações. A requisição tem teto de 8,5 s, limite de inatividade de 4 s, teto de bytes em streaming e verificação de assinatura do formato. Cookies, cabeçalhos internos e credenciais da sessão não são encaminhados. [Guia de prevenção de SSRF da OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)
- Sessão, módulo, permissão de escrita e empresa são exigidos no preparo. Os limites são 24 preparos por usuário/empresa e 80 por empresa por minuto, com até dois trabalhos simultâneos por empresa e por instância. A concessão de simultaneidade distribuída expira em 45 s.
- RLS, revogação da Data API e chaves estrangeiras impedem vínculo de uma mídia de outra empresa. A rota pública de imagem usa assinatura por posição e valida o estado e a validade da aprovação. A troca do token invalida as assinaturas anteriores. O portal conserva seu controle de cliente, módulo, sessão ou token.

## Medições locais

As amostras sintéticas medem o caminho Sharp da miniatura. A última linha usa uma imagem pública baixada pelo capturador HTTPS. Os números mostram bytes do arquivo, sem incluir índices e outros metadados do banco.

| Amostra | Entrada | WebP | Redução | Saída |
| --- | ---: | ---: | ---: | --- |
| PNG transparente | 15.022 B | 1.284 B | 91,5% | 800 × 800 |
| PNG grande com texto pequeno | 11.461.689 B | 224.376 B | 98,0% | 1.080 × 720 |
| JPEG com orientação EXIF | 6.580 B | 1.470 B | 77,7% | 720 × 1.080 |
| JPEG panorâmico | 21.867 B | 1.254 B | 94,3% | 1.080 × 608 |
| WebP pequeno | 230 B | 230 B | 0% | 180 × 320 |
| Foto pública via HTTPS | 44.891 B | 38.956 B | 13,2% | 550 × 368 |

O Sharp processou as cinco amostras sintéticas entre 11 e 214 ms em uma execução local. Em uploads novos, o binário evita o acréscimo de aproximadamente 33% da representação Base64 do mesmo arquivo, antes da eventual duplicação do campo legado. Nas publicações externas recuperadas, cada imagem inédita acrescenta ao banco apenas sua miniatura. Em duplicatas da mesma empresa, há um único binário mais as referências. O volume do acervo e a latência em produção não foram medidos. [Imagem pública do teste](https://www.gstatic.com/webp/gallery/1.jpg)

## Recuperação e publicação

A migration aditiva está em `prisma/migrations/20261209120000_publication_media/migration.sql`. Aplique-a antes de ativar a nova versão no ambiente correspondente. Valide primeiro em homologação. Em caso de rollback do aplicativo, mantenha a migration e use uma versão que leia as referências privadas. Uma versão anterior ao módulo de ativos não consegue ler uploads gravados apenas no novo formato.

Defina `NVHUB_PUBLICATION_MAINTENANCE_DATABASE_URL` com o destino autorizado em uma sessão segura. Imprima ou grave a saída NDJSON em local restrito para revisar os lotes.

```powershell
node scripts/publication-media-maintenance.mjs recover --organization ID_DA_EMPRESA --limit 12
node scripts/publication-media-maintenance.mjs recover --organization ID_DA_EMPRESA --limit 12 --after CURSOR_DA_SIMULACAO
node scripts/publication-media-maintenance.mjs recover --organization ID_DA_EMPRESA --all --limit 12
node scripts/publication-media-maintenance.mjs orphans --organization ID_DA_EMPRESA --limit 12
```

A simulação de recuperação funciona antes da migration. Lê o Supabase em modo somente leitura e baixa, valida e comprime cada origem em memória. Com `--all`, percorre todos os lotes e soma o armazenamento adicional após deduplicação por empresa. `--all` sem `--organization` exige escopo autorizado para todo o banco. O resumo informa recuperáveis, falhas, bytes estimados e o próximo cursor no modo por lote. `manual-review` identifica a posição que precisa de conferência ou substituição. O modo de simulação de órfãos informa candidatos e tamanho após sete dias de carência e depende da migration. O modo `--apply` deve ser usado em produção somente após backup, revisão do relatório e autorização. Registre o último cursor concluído. Reexecutar um lote é seguro, pois a rotina verifica a versão da publicação e a existência da referência antes de gravar.

## Arquivos e validação

| Área | Arquivos |
| --- | --- |
| Painel e editor | `app/publicacoes/PublicacoesView.tsx`, `PublicacoesPageClient.tsx`, `PublicationEditor.tsx`, `publication-ui.tsx`, `publications.css`, `error.tsx` |
| Ações e mídia | `app/publicacoes/actions.ts`, `media-actions.ts`, `publication-image.worker.ts`, `lib/publication-media.ts`, `publication-image-browser.ts`, `publication-image-server.ts`, `publication-image-download.ts`, `publication-media-store.ts` |
| Consumidores | `app/api/publications/`, `app/api/publication-preview/`, `app/api/client-portal/route.ts`, `app/api/portal/[accessId]/media/`, `app/portal/portal-social-view.tsx`, `app/publicacao/[id]/aprovacao/page.tsx`, `components/ui/publication-creative.tsx`, `operational-planner.tsx`, `modal.tsx`, `lib/portal-data.ts`, `proxy.ts`, `types/index.ts` |
| Banco e manutenção | `prisma/schema.prisma`, migration `20261209120000_publication_media`, `scripts/publication-media-maintenance.mjs` |
| Testes | `scripts/test-publication-media.mjs`, `test-publication-storage.mjs`, `test-publications-browser.mjs`, `test-publications-connected.mjs`, `test-publications-lab.mjs`, `test-portal-database.mjs`, `test-security.mjs`, `package.json` |

A implementação e a revisão usaram UNSLOP UI, Frontend Design, Frontend Skill, Morales UI Premium, UX Copy, Design System, Design Critique, Accessibility Review, Cybersecurity Unified e Playwright. As regras de texto vieram da versão integrada de UNSLOP UI. O contador de revisão passou de 12 ocorrências para uma. A ocorrência restante é a borda interna da visualização selecionada. As transições usam CSS com suporte a `prefers-reduced-motion`.

TypeScript, ESLint no código da aplicação e dos testes, o build Webpack, as 120 verificações da suíte de segurança e as suítes de mídia, PostgreSQL descartável, planner e portal passaram. O Turbopack falhou ao iniciar um subprocesso de CSS no Windows. O ESLint na raiz também percorre os bundles locais de vídeo em `marketing/`, que possuem erros próprios. As 20 capturas Playwright no Edge cobrem painel e editor a 1.920, 2.560, 1.366, 768 e 390 px nos dois temas. O teste no navegador enviou um PNG de 5,3 MB e obteve WebP de 459 KB. Também verificou o enquadramento da prévia vertical, carrossel, edição, aprovação, restauração e descarte de alterações.

O laboratório conectado verificou sessão, captura e armazenamento de URL, navegação pelo planner, decisão no portal, solicitação de ajustes pelo link público e revogação da assinatura anterior ao editar. A simulação encontrou uma imagem recuperável de 38.956 bytes e sinalizou outra origem para revisão manual. A aplicação e a reexecução deixaram uma única referência. A simulação de órfãos localizou um ativo de 76 bytes, removido no teste junto com seu preparo expirado. O binário idêntico da outra empresa permaneceu disponível.

Para repetir a suíte conectada, prepare o build com `npm run build -- --webpack` e informe os caminhos de dependências e do navegador pelas variáveis `NVHUB_PORTAL_TEST_LIBS`, `NVHUB_PUBLICATIONS_TEST_LIBS` e `NVHUB_PUBLICATIONS_TEST_BROWSER`. Execute `npm run test:publication-connected`. A suíte inicia banco descartável, testa a manutenção e serve o build em loopback. As 20 capturas visuais usam `npm run test:publication-browser` com um servidor sandbox em `NVHUB_PUBLICATIONS_TEST_ORIGIN`.

A validação com o acervo real, a medição de latência em produção e a liberação da migration dependem da rodada de homologação e das autorizações do ambiente. A revisão de teclado e contraste foi no Edge. A matriz local não cobre leitores de tela, codecs de vídeo além de MP4/WebM ou todos os estados de transferência de origens externas.
