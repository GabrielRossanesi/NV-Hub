-- Verificacao real com a propria role; nenhuma escrita, application table ou seed.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout='15s';
SELECT jsonb_build_object('role',current_user,'database',current_database(),
  'instance',(SELECT to_jsonb(i) FROM nvhub_homologacao_control.inspect_instance() i),
  'marker',(SELECT jsonb_agg(to_jsonb(i)) FROM nvhub_homologacao_control.identity i));
ROLLBACK;
