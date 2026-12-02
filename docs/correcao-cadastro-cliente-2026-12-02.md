# Correção do cadastro de clientes — 2 de dezembro de 2026

O cadastro e a edição de clientes com responsável selecionado podiam falhar com `P2028`. Os logs de produção registraram o erro em `/clientes` tanto na versão anterior quanto na versão com consulta de CNPJ, portanto a falha não começou na consulta pública.

A transação de gravação chamava `resolveResponsible`, que consultava o Prisma global em vez do cliente da transação. Com `connection_limit=1`, a transação reservava a única conexão e a consulta do responsável aguardava essa mesma conexão até a transação expirar.

`resolveResponsible` agora aceita um cliente de banco opcional; cadastro e edição passam `tx`. Os demais consumidores, que resolvem o responsável antes de abrir a transação, preservam o comportamento anterior. Limites de plano, validação do responsável na empresa, permissões, isolamento e auditoria permanecem ativos. Não há mudança no schema nem necessidade de migration.

## Evidências

- Logs sanitizados de produção: `Error in createClient server action`, código `P2028`, inclusive antes da integração CNPJ.
- Diagnóstico no banco configurado, sem dados cadastrais nem gravações: transação explicitamente `READ ONLY`, apenas `SELECT 1`, Prisma com uma conexão. Consulta global dentro da transação reproduziu `P2028`; usando o cliente da transação, concluiu normalmente.
- Regressão com I/O substituído: seis cenários adicionais conferem o bloqueio de query fora da transação, criação com responsável por ID/nome, edição, responsável opcional, rejeição de outra empresa/ambiguidade e rollback por falha de auditoria. Total: 114 cenários de segurança aprovados.

A correção foi preparada localmente. O cadastro autenticado em produção precisa ser reconferido após a publicação. Nenhum cliente real foi criado ou alterado neste diagnóstico.
