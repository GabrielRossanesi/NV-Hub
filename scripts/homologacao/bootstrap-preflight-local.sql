-- Somente leitura, na MESMA sessao que criara os objetos depois de autorizado.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT current_database()='postgres' AND current_user='postgres'
  AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=5432
  AND current_setting('server_version_num')::int / 10000=16
  AND current_setting('data_directory')='C:/Program Files/PostgreSQL/16/data'
  AND current_setting('hba_file')='C:/Program Files/PostgreSQL/16/data/pg_hba.conf'
  AND current_setting('password_encryption')='scram-sha-256'
  AND (SELECT system_identifier::text FROM pg_control_system())='7616508317758416964'
  AND NOT EXISTS(SELECT 1 FROM pg_database WHERE datname='nvhub_homologacao')
  AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('nvhub_homolog_runtime','nvhub_homolog_migrator')) AS resume_destination_safe \gset
\if :resume_destination_safe
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_RESUME_DESTINATION_CHANGED'; END $$;
\endif
WITH rules AS (
 SELECT *,row_number() OVER(ORDER BY rule_number) AS pos FROM pg_hba_file_rules WHERE rule_number IS NOT NULL
)
SELECT count(*)=10 AND bool_and(error IS NULL AND auth_method<>'trust')
 AND bool_and(CASE WHEN pos<=4 THEN user_name=ARRAY['nvhub_homolog_runtime','nvhub_homolog_migrator']::text[] AND
 CASE pos
  WHEN 1 THEN type='host' AND database=ARRAY['nvhub_homologacao']::text[] AND address='127.0.0.1' AND netmask='255.255.255.255' AND auth_method='scram-sha-256'
  WHEN 2 THEN type='host' AND database=ARRAY['all']::text[] AND address='0.0.0.0' AND netmask='0.0.0.0' AND auth_method='reject'
  WHEN 3 THEN type='host' AND database=ARRAY['all']::text[] AND address='::' AND netmask='::' AND auth_method='reject'
  WHEN 4 THEN type='local' AND database=ARRAY['all']::text[] AND auth_method='reject'
  ELSE false END ELSE auth_method='scram-sha-256' END) AS resume_hba_safe
FROM rules \gset
\if :resume_hba_safe
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_RESUME_HBA_CHANGED'; END $$;
\endif
ROLLBACK;
