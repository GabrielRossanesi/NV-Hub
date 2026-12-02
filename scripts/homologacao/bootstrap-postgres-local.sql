-- ESCRITA ADMINISTRATIVA. Somente bootstrap local explicitamente autorizado.
-- Abrir psql interativo -X -W -h 127.0.0.1 -p 5432 -U postgres -d postgres.
-- Definir bootstrap_approved e database_identity conforme o guia, depois \i.
\set ON_ERROR_STOP on
\set ECHO none
\ir bootstrap-preflight-local.sql
\if :{?bootstrap_provenance}
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
-- Serializa somente outros bootstraps NV Hub que usam o mesmo protocolo.
SELECT pg_try_advisory_lock(761650831, 13001) AS bootstrap_lock_acquired \gset
\if :bootstrap_lock_acquired
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_BOOTSTRAP_BUSY'; END $$;
\endif
\if :{?bootstrap_approved}
\else
  \echo 'BLOCKED: bootstrap sem autorizacao especifica.'
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
\if :{?database_identity}
\else
  \echo 'BLOCKED: identidade exclusiva ausente.'
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
SELECT :'bootstrap_approved' = 'APPROVED_LOCAL_BOOTSTRAP_ONLY'
  AND :'database_identity' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
  AND :'bootstrap_provenance' ~ '^nvhub-local-bootstrap-v1:[a-f0-9-]{36}:[a-f0-9-]{36}:7616508317758416964$'
  AND split_part(:'bootstrap_provenance', ':', 3) = :'database_identity'
  AND current_database() = 'postgres' AND current_user = 'postgres'
  AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 5432
  AND current_setting('server_version_num')::int / 10000 = 16
  AND (SELECT system_identifier::text FROM pg_control_system()) = '7616508317758416964'
  AND NOT EXISTS (SELECT 1 FROM pg_hba_file_rules WHERE auth_method = 'trust' OR error IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'nvhub_homologacao')
  AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('nvhub_homolog_runtime', 'nvhub_homolog_migrator'))
  AS bootstrap_safe \gset
\if :bootstrap_safe
\else
  \echo 'BLOCKED: destino, autenticacao ou nomes existentes exigem revisao; nada criado.'
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
-- Primeira escrita: somente depois de todas as verificacoes acima.
-- NOLOGIN preserva isolamento se o bootstrap for interrompido.
BEGIN;
CREATE ROLE nvhub_homolog_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 8;
CREATE ROLE nvhub_homolog_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
COMMENT ON ROLE nvhub_homolog_runtime IS :'bootstrap_provenance';
COMMENT ON ROLE nvhub_homolog_migrator IS :'bootstrap_provenance';
COMMIT;
CREATE DATABASE nvhub_homologacao OWNER postgres TEMPLATE template0 ENCODING 'UTF8';
COMMENT ON DATABASE nvhub_homologacao IS :'bootstrap_provenance';
\connect nvhub_homologacao postgres 127.0.0.1 5432
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'nvhub_homologacao' OR inet_server_addr() <> '127.0.0.1'::inet
    OR (SELECT system_identifier::text FROM pg_control_system()) <> '7616508317758416964'
    OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public')
  THEN RAISE EXCEPTION 'HOMOLOG_DESTINATION_MISMATCH'; END IF;
END $$;
REVOKE ALL ON DATABASE nvhub_homologacao FROM PUBLIC;
GRANT CONNECT ON DATABASE nvhub_homologacao TO nvhub_homolog_runtime, nvhub_homolog_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO nvhub_homolog_runtime, nvhub_homolog_migrator;
GRANT CREATE ON SCHEMA public TO nvhub_homolog_migrator;
CREATE SCHEMA nvhub_homologacao_control AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA nvhub_homologacao_control FROM PUBLIC;
CREATE TABLE nvhub_homologacao_control.identity (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  identity uuid NOT NULL UNIQUE, environment text NOT NULL CHECK (environment = 'homologacao'),
  target_mode text NOT NULL CHECK (target_mode = 'postgres-local'),
  database_name text NOT NULL CHECK (database_name = 'nvhub_homologacao'),
  instance_system_identifier text NOT NULL CHECK (instance_system_identifier = '7616508317758416964')
);
INSERT INTO nvhub_homologacao_control.identity
  (identity, environment, target_mode, database_name, instance_system_identifier)
VALUES (:'database_identity'::uuid, 'homologacao', 'postgres-local', current_database(),
  (SELECT system_identifier::text FROM pg_control_system()));
-- Sem argumentos, somente leitura e search_path fixo. Nao concede leitura de
-- arquivos nem roles globais aos usuarios da aplicacao.
CREATE FUNCTION nvhub_homologacao_control.inspect_instance()
RETURNS TABLE(system_identifier text, server_major int, address text, port int,
  hba_isolated boolean, control_protected boolean, database_privileges_limited boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH rules AS (
    SELECT *, row_number() OVER (ORDER BY rule_number) AS position
    FROM pg_catalog.pg_hba_file_rules WHERE rule_number IS NOT NULL
  ), prefix AS (
    SELECT count(*) = 4 AND bool_and(
      user_name = ARRAY['nvhub_homolog_runtime','nvhub_homolog_migrator']::text[]
      AND CASE position
        WHEN 1 THEN type = 'host' AND database = ARRAY['nvhub_homologacao']::text[]
          AND address = '127.0.0.1' AND netmask = '255.255.255.255' AND auth_method = 'scram-sha-256'
        WHEN 2 THEN type = 'host' AND database = ARRAY['all']::text[]
          AND address = '0.0.0.0' AND netmask = '0.0.0.0' AND auth_method = 'reject'
        WHEN 3 THEN type = 'host' AND database = ARRAY['all']::text[]
          AND address = '::' AND netmask = '::' AND auth_method = 'reject'
        WHEN 4 THEN type = 'local' AND database = ARRAY['all']::text[] AND auth_method = 'reject'
        ELSE false END) AS safe
    FROM rules WHERE position <= 4
  )
  SELECT (SELECT cs.system_identifier::text FROM pg_catalog.pg_control_system() cs),
    current_setting('server_version_num')::int / 10000,
    host(inet_server_addr()), inet_server_port(),
    (SELECT safe FROM prefix) AND NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_hba_file_rules WHERE auth_method = 'trust' OR error IS NOT NULL),
    (SELECT r.rolsuper FROM pg_catalog.pg_namespace n JOIN pg_catalog.pg_roles r ON r.oid = n.nspowner WHERE n.nspname = 'nvhub_homologacao_control')
      AND (SELECT r.rolsuper FROM pg_catalog.pg_class c JOIN pg_catalog.pg_roles r ON r.oid = c.relowner WHERE c.oid = 'nvhub_homologacao_control.identity'::regclass)
      AND (SELECT r.rolsuper AND p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog']::text[]
        AND NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
        FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles r ON r.oid = p.proowner WHERE p.oid = 'nvhub_homologacao_control.inspect_instance()'::regprocedure),
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles r
      WHERE r.rolname IN ('nvhub_homolog_runtime','nvhub_homolog_migrator')
      AND (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls
        OR has_database_privilege(r.oid, current_database(), 'CREATE,TEMP')
        OR EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname NOT IN ('public', 'pg_catalog', 'information_schema') AND has_schema_privilege(r.oid, n.oid, 'CREATE'))))
$$;
REVOKE ALL ON FUNCTION nvhub_homologacao_control.inspect_instance() FROM PUBLIC;
GRANT USAGE ON SCHEMA nvhub_homologacao_control TO nvhub_homolog_runtime, nvhub_homolog_migrator;
GRANT SELECT ON nvhub_homologacao_control.identity TO nvhub_homolog_runtime, nvhub_homolog_migrator;
GRANT EXECUTE ON FUNCTION nvhub_homologacao_control.inspect_instance() TO nvhub_homolog_runtime, nvhub_homolog_migrator;
COMMIT;
SELECT hba_isolated AND control_protected AND database_privileges_limited AS isolation_ready
  FROM nvhub_homologacao_control.inspect_instance() \gset
\if :isolation_ready
\else
  \echo 'BLOCKED: roles permanecem NOLOGIN. Revisar isolamento/HBA com autorizacao especifica; nao reutilizar bootstrap.'
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
-- Prompts ocultos. Nenhuma senha no arquivo, URL, argumento ou historico SQL.
SET password_encryption = 'scram-sha-256';
\password nvhub_homolog_runtime
\password nvhub_homolog_migrator
-- Nao habilitar LOGIN para password vazio/nao SCRAM ou isolamento incompleto.
-- Consulta somente booleanos; nenhum hash e retornado ou registrado.
BEGIN;
DO $$ BEGIN
  IF (SELECT count(*) <> 2 OR NOT COALESCE(bool_and(rolpassword LIKE 'SCRAM-SHA-256$%'),false)
      FROM pg_authid WHERE rolname IN ('nvhub_homolog_runtime','nvhub_homolog_migrator'))
    OR NOT (SELECT hba_isolated AND control_protected AND database_privileges_limited
      FROM nvhub_homologacao_control.inspect_instance())
  THEN RAISE EXCEPTION 'HOMOLOG_PASSWORD_OR_ISOLATION_INVALID'; END IF;
END $$;
ALTER ROLE nvhub_homolog_runtime LOGIN;
ALTER ROLE nvhub_homolog_migrator LOGIN;
COMMIT;
\echo 'Bootstrap concluido; migrations e provisionamento continuam exigindo autorizacoes separadas.'
