# Homologação do Controle de Publicações

9 de dezembro de 2026

## Homologação funcional

O build com Webpack rodou com configuração local. Playwright e Edge acessaram a aplicação conectada a um PostgreSQL descartável, com dois workspaces de teste. A migration `20261209120000_publication_media` foi aplicada nesse laboratório.

- A captura de uma URL pública gerou WebP, e a publicação persistiu junto com uma mídia local. A prévia continuou disponível com as requisições externas bloqueadas no navegador.
- A imagem privada respondeu pela rota autorizada, com revalidação de cache. O segundo workspace e o portal de outro cliente receberam HTTP 404 para a mesma mídia.
- A solicitação de ajustes pelo link público foi registrada. A edição revogou a assinatura anterior. A aprovação pelo portal e a prévia no planner passaram.
- A manutenção recuperou uma mídia de teste. A reexecução não criou outra referência. A limpeza removeu apenas o objeto órfão elegível e o preparo expirado do workspace alvo. O objeto idêntico de outro workspace permaneceu.
- As 120 verificações da suíte de segurança, as suítes de planner e portal e os testes da conversão e do dry-run passaram.

## Dry-run do acervo real

O Supabase foi consultado em transações PostgreSQL somente leitura. A simulação percorreu cinco lotes de até 12 publicações no único workspace com publicações. Ela consultou as 82 URLs distintas referenciadas, aplicou os limites de captura e compressão e descartou os binários ao fim da medição. O relatório por posição usa IDs internos e omite URLs e conteúdo de mídia.

| Resultado | Total |
| --- | ---: |
| Publicações examinadas | 55 |
| Publicações não arquivadas | 51 |
| Publicações arquivadas | 4 |
| Publicações com referências externas | 53 |
| Referências a imagens externas | 84 |
| URLs externas distintas | 82 |
| Imagens legadas embutidas excluídas da simulação | 2 |
| Referências recuperáveis | 2 |
| Referências com HTTP 404 | 82 |
| Publicações com referências externas indisponíveis | 52 |

As 84 referências externas pertencem ao mesmo host do ImgBB. A primeira passagem terminou sem miniaturas válidas. Na segunda, com diagnóstico HTTP sanitizado, 82 referências retornaram HTTP 404. As outras duas mídias pertencem a uma única publicação arquivada. Nenhuma mídia de publicação não arquivada foi recuperável nas duas passagens.

| Mídia recuperável | Original | WebP |
| --- | ---: | ---: |
| Primeira posição | 28.762 B | 7.908 B |
| Segunda posição | 386.353 B | 13.700 B |
| Total | 415.115 B | 21.608 B |

As duas miniaturas ocupariam 21.608 bytes de armazenamento binário, além das referências e índices. Não houve deduplicação entre elas. A redução de 94,8% compara os bytes baixados aos WebPs gerados. Os arquivos remotos não são removidos pelo NV Hub.

Das 52 publicações afetadas pelo HTTP 404, 49 não estão arquivadas e contêm 74 referências indisponíveis. As três arquivadas restantes somam oito referências. Para esses casos, o acervo precisa de arquivos originais, cópias autorizadas ou URLs válidas de substituição. A observação de HTTP 404 descreve a resposta durante a simulação.

## Estado de produção

A conferência do catálogo encontrou 55 publicações, quatro arquivadas e nenhuma aplicação da migration `20261209120000_publication_media`. A tabela de ativos permanece ausente. A tarefa não executou deploy, gravação de mídia, alteração de publicações, migration ou limpeza em produção.

A homologação valida o fluxo para arquivos novos e substituições. O lote real recuperaria somente as duas mídias arquivadas encontradas na segunda passagem. A aplicação da migration e qualquer gravação em massa aguardam decisão separada.
