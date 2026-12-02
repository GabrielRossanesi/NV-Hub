-- Preparado no Prompt 01.1. NÃO executado contra banco real nesta rodada.
-- Usar somente após identificar e autorizar a conexão de leitura.
-- Exemplo sem credenciais na linha de comando:
-- psql --dbname="service=nvhub_homologacao_readonly" --no-psqlrc --set=ON_ERROR_STOP=1 --file=scripts/inspect-db-readonly.sql
-- O service precisa existir na configuração privada do PostgreSQL do operador.
-- Inspeciona metadados e contagens; não retorna conteúdo de usuários ou tokens.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';

SELECT current_setting('server_version') AS postgres_version,
       current_schema() AS schema_name,
       current_setting('search_path') AS search_path,
       current_setting('transaction_read_only') AS read_only;

-- Com pooler, descreve o trecho backend -> PostgreSQL; não certifica sozinho
-- o TLS entre o cliente e o pooler.
SELECT ssl, version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid();

WITH expected(name) AS (VALUES
  ('user'), ('session'), ('account'), ('verification'), ('organization'),
  ('member'), ('invitation'), ('organization_feature'), ('audit_log'),
  ('client'), ('task'), ('task_note'), ('publication'), ('_prisma_migrations')
)
SELECT name, to_regclass(format('%I.%I', current_schema(), name)) IS NOT NULL AS present
FROM expected ORDER BY name;

-- Se o histórico estiver ausente, ON_ERROR_STOP aborta a inspeção.
-- Não selecionar logs de falhas: podem conter dados sensíveis do driver.
SELECT migration_name, checksum, finished_at IS NOT NULL AS finished,
       rolled_back_at IS NOT NULL AS rolled_back, applied_steps_count
FROM "_prisma_migrations" ORDER BY migration_name;

SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = current_schema()
  AND table_name IN ('user', 'session', 'account', 'verification', 'organization',
    'member', 'invitation', 'organization_feature', 'audit_log', 'client',
    'task', 'task_note', 'publication')
ORDER BY table_name, ordinal_position;

SELECT conrelid::regclass AS table_name, conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE contype IN ('f', 'u', 'p')
  AND connamespace = (SELECT oid FROM pg_namespace WHERE nspname = current_schema())
ORDER BY conrelid::regclass::text, conname;

SELECT tablename, indexname, indexdef
FROM pg_indexes WHERE schemaname = current_schema()
ORDER BY tablename, indexname;

SELECT count(*) FILTER (WHERE a."userId" IS NULL) AS external_actor_rows,
       count(*) FILTER (WHERE a."userId" IS NOT NULL AND u.id IS NULL) AS invalid_user_links,
       count(*) FILTER (WHERE o.id IS NULL) AS invalid_organization_links
FROM "audit_log" a LEFT JOIN "user" u ON u.id = a."userId"
LEFT JOIN "organization" o ON o.id = a."organizationId";

SELECT 'task_client_tenant_mismatch' AS check_name, count(*) AS violations
FROM "task" t JOIN "client" c ON c.id = t."clientId"
WHERE t."organizationId" <> c."organizationId"
UNION ALL
SELECT 'publication_client_tenant_mismatch', count(*)
FROM "publication" p JOIN "client" c ON c.id = p."clientId"
WHERE p."organizationId" <> c."organizationId"
UNION ALL
SELECT 'task_note_tenant_mismatch', count(*)
FROM "task_note" n JOIN "task" t ON t.id = n."taskId"
WHERE n."organizationId" <> t."organizationId"
UNION ALL
SELECT 'task_assignee_not_member', count(*)
FROM "task" t LEFT JOIN "member" m
  ON m."organizationId" = t."organizationId" AND m."userId" = t."assignedUserId"
WHERE t."assignedUserId" IS NOT NULL AND m.id IS NULL;

-- RLS/grants são uma verificação distinta da autorização via Prisma/Better Auth.
-- O resultado precisa ser confrontado com os schemas expostos na Data API.
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled,
       r.rolname AS api_role,
       has_table_privilege(r.oid, c.oid, 'SELECT') AS can_select,
       has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
       has_table_privilege(r.oid, c.oid, 'UPDATE') AS can_update,
       has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_roles r ON r.rolname IN ('anon', 'authenticated')
WHERE n.nspname = current_schema() AND c.relkind = 'r'
ORDER BY c.relname, r.rolname;

-- Somente inventário; revisar as expressões das políticas separadamente no
-- painel autorizado antes de concluir que elas impõem isolamento por tenant.
SELECT tablename, policyname, permissive, roles, cmd
FROM pg_policies WHERE schemaname = current_schema()
ORDER BY tablename, policyname;

-- Identificar resíduos de fault injection após interrupção abrupta da suíte.
-- Não executar DROP automaticamente: revisar destino e autorização primeiro.
SELECT c.relname AS table_name, t.tgname AS trigger_name
FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = current_schema() AND NOT t.tgisinternal
ORDER BY c.relname, t.tgname;

ROLLBACK;
