-- Autorizacao restrita ao reload e leitura; nenhum banco/role criado aqui.
\set ON_ERROR_STOP on
\set ECHO none
SELECT current_database() = 'postgres' AND current_user = 'postgres'
  AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 5432
  AND current_setting('server_version_num')::int / 10000 = 16
  AND (SELECT system_identifier::text FROM pg_control_system()) = '7616508317758416964'
  AND NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'nvhub_homologacao')
  AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('nvhub_homolog_runtime','nvhub_homolog_migrator')) AS destination_safe \gset
\if :destination_safe
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
WITH rules AS (
  SELECT *, row_number() OVER (ORDER BY rule_number) AS pos FROM pg_hba_file_rules WHERE rule_number IS NOT NULL
)
SELECT count(*) = 10 AND bool_and(error IS NULL AND auth_method <> 'trust')
  AND count(*) FILTER (WHERE pos <= 4) = 4
  AND bool_and(CASE WHEN pos <= 4 THEN user_name = ARRAY['nvhub_homolog_runtime','nvhub_homolog_migrator']::text[] AND
    CASE pos
      WHEN 1 THEN type = 'host' AND database = ARRAY['nvhub_homologacao']::text[] AND address = '127.0.0.1' AND netmask = '255.255.255.255' AND auth_method = 'scram-sha-256'
      WHEN 2 THEN type = 'host' AND database = ARRAY['all']::text[] AND address = '0.0.0.0' AND netmask = '0.0.0.0' AND auth_method = 'reject'
      WHEN 3 THEN type = 'host' AND database = ARRAY['all']::text[] AND address = '::' AND netmask = '::' AND auth_method = 'reject'
      WHEN 4 THEN type = 'local' AND database = ARRAY['all']::text[] AND auth_method = 'reject'
      ELSE false END
    ELSE auth_method = 'scram-sha-256' END) AS hba_safe
FROM rules \gset
\if :hba_safe
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
SELECT clock_timestamp() AS reload_requested_at, pg_reload_conf() AS reload_requested \gset
\if :reload_requested
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
SELECT pg_sleep(1) AS waited \gset
SELECT pg_conf_load_time() >= :'reload_requested_at'::timestamptz AS reload_observed \gset
\if :reload_observed
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
\o :reload_report
SELECT jsonb_build_object('status','hba-reload-verified','at',clock_timestamp(),
  'systemIdentifier',(SELECT system_identifier::text FROM pg_control_system()),
  'reloadRequested',true,'reloadObserved',true,'loadedAt',pg_conf_load_time(),
  'rules',(SELECT jsonb_agg(jsonb_build_object('order',rule_number,'type',type,'databases',database,'roles',user_name,'address',address,'netmask',netmask,'method',auth_method,'hasError',error IS NOT NULL) ORDER BY rule_number) FROM pg_hba_file_rules));
\o
