# Correção do cadastro de clientes — 2 de dezembro de 2026

O cadastro e a edição de clientes com responsável selecionado podiam falhar com `P2028`. Os logs de produção registraram o erro em `/clientes` tanto na versão anterior quanto na versão com consulta de CNPJ, portanto a falha não começou na consulta pública.

A transação de gravação chamava `resolveResponsible`, que consultava o Prisma global em vez do cliente da transação. Com `connection_limit=1`, a transação reservava a única conexão e a consulta do responsável aguardava essa mesma conexão até a transação expirar.

`resolveResponsible` agora aceita um cliente de banco opcional; cadastro e edição passam `tx`. Os demais consumidores, que resolvem o responsável antes de abrir a transação, preservam o comportamento anterior. Limites de plano, validação do responsável na empresa, permissões, isolamento e auditoria permanecem ativos. Não há mudança no schema nem necessidade de migration.

## Evidências

- Logs sanitizados de produção: `Error in createClient server action`, código `P2028`, inclusive antes da integração CNPJ.
- Diagnóstico no banco configurado, sem dados cadastrais nem gravações: transação explicitamente `READ ONLY`, apenas `SELECT 1`, Prisma com uma conexão. Consulta global dentro da transação reproduziu `P2028`; usando o cliente da transação, concluiu normalmente.
- Regressão com I/O substituído: seis cenários adicionais conferem o bloqueio de query fora da transação, criação com responsável por ID/nome, edição, responsável opcional, rejeição de outra empresa/ambiguidade e rollback por falha de auditoria. Total: 114 cenários de segurança aprovados.

A correção foi publicada no commit `854a35b793586985b1cbbb26e6b9eef22f7a7286`, deployment `dpl_7QhnhqFb7dBZ7Z3sWRs1UrzvVsAi`, em `https://hub.nvcore.com.br`.

## Validação autorizada em produção

Em 2 de dezembro de 2026, o usuário autorizou o teste com dados fictícios e sua exclusão ao final. Como o navegador estava indisponível no chat, a validação usou HTTP autenticado contra a aplicação publicada, com as referências das Server Actions obtidas dos próprios arquivos públicos do formulário.

- Empresa e conta temporárias isoladas, com papel `member`, sem papel de plataforma e sem acesso aos clientes reais. Login normal pelo Better Auth, sem fabricar sessões ou enfraquecer MFA.
- Cadastro de cliente fictício com responsável selecionado pelo nome: sucesso em 428 ms, persistência e evento `CLIENT_CREATED` conferidos no banco.
- Nova requisição de listagem: cliente retornado corretamente, comprovando persistência entre requisições.
- Edição do mesmo cliente com responsável: sucesso em 365 ms, persistência e evento `CLIENT_UPDATED` conferidos.
- Nenhum `P2028` nos logs de `/clientes` durante a janela dos testes.
- Limpeza verificada por IDs exclusivos: nenhum cliente, empresa, usuário, vínculo, sessão, credencial, evento pessoal ou auditoria do teste remanescente. Os dois clientes reais preservaram seus IDs e datas de alteração; contagem antes/depois: 2/2.

A primeira execução confirmou cadastro e leitura, mas o roteiro identificou incorretamente a referência da ação de edição; os dados dessa execução também foram removidos. Após corrigir apenas o roteiro, a execução completa passou. O erro transitório `UNEXPECTED` desse primeiro roteiro foi atribuído à chamada da ação errada, sem ocorrência de `P2028`.

Execução completa: `663b87e3-dc7d-4a6f-99dc-229feab5d8b5`. Recibo sanitizado em `.homologacao/client-production-check/663b87e3-dc7d-4a6f-99dc-229feab5d8b5.json`, ignorado pelo Git. Credenciais temporárias não foram gravadas no recibo. Contadores compartilhados de proteção de login não foram apagados. Nenhum cliente real foi criado ou alterado. A validação comprova o fluxo autenticado de servidor; não inclui interação visual no navegador nesta etapa.
