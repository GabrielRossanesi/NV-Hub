-- FUTURO: apos nove migrations, somente no banco novo e mediante autorizacao.
\set ON_ERROR_STOP on
\if :{?grants_approved}
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
\if :{?database_identity}
\else
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
-- Gate 2C: explicit separate authorization; no seed or migration.
-- Checks and grants share one transaction. Any error rolls everything back.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';
SELECT :'grants_approved' = 'APPROVED_LOCAL_RUNTIME_GRANTS'
  AND :'database_identity' = '85d36568-0231-442b-a999-2553f0d2b8cb'
  AND current_user = 'postgres' AND current_database() = 'nvhub_homologacao'
  AND inet_server_addr() = '127.0.0.1'::inet AND inet_server_port() = 5432
  AND (SELECT system_identifier::text FROM pg_control_system()) = '7616508317758416964'
  AND (SELECT count(*)=1 AND bool_and(identity = :'database_identity'::uuid AND environment='homologacao' AND target_mode='postgres-local' AND database_name=current_database() AND instance_system_identifier='7616508317758416964') FROM nvhub_homologacao_control.identity)
  AND (SELECT count(*) = 9 AND bool_and(finished_at IS NOT NULL AND rolled_back_at IS NULL)
    AND encode(sha256(convert_to(string_agg(migration_name||':'||checksum,E'\n' ORDER BY migration_name),'UTF8')),'hex')='932b0aa7fa56a78166943f5be347833bc0c86f2ef774f2b266438b2caf9496f4' FROM public._prisma_migrations)
  AND (SELECT hba_isolated AND control_protected AND database_privileges_limited FROM nvhub_homologacao_control.inspect_instance())
  AND (SELECT rolcanlogin AND rolconnlimit=8 AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls OR rolinherit)
    AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
    AND NOT has_schema_privilege(r.oid,'public','CREATE')
    AND NOT has_database_privilege(r.oid,current_database(),'CREATE,TEMP')
    AND NOT has_schema_privilege(r.oid,'nvhub_homologacao_control','CREATE')
    AND NOT has_table_privilege(r.oid,'nvhub_homologacao_control.identity','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER')
    AND NOT has_table_privilege(r.oid,'public._prisma_migrations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
    FROM pg_roles r WHERE rolname='nvhub_homolog_runtime')
  AND (SELECT count(*)=14 AND bool_and(c.relowner=(SELECT oid FROM pg_roles WHERE rolname='nvhub_homolog_migrator'))
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r')
  AS grants_safe \gset
\if :grants_safe
\else
  \echo 'BLOCKED: grants sem identidade/historico/isolamento confirmado.'
  DO $$ BEGIN RAISE EXCEPTION 'HOMOLOG_GUARD_BLOCKED'; END $$;
\endif
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."user", public.session,
  public.account, public.verification, public.organization, public.member,
  public.invitation, public.organization_feature, public.audit_log,
  public.client, public.task, public.task_note, public.publication TO nvhub_homolog_runtime;
COMMIT;
