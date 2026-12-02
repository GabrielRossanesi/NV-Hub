BEGIN;

DO $$
DECLARE
    runtime_oid oid;
BEGIN
    SELECT oid INTO runtime_oid FROM pg_roles
    WHERE rolname = 'nvhub_runtime' AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls
        AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication;

    IF runtime_oid IS NULL OR EXISTS (SELECT FROM pg_auth_members WHERE member = runtime_oid)
        OR EXISTS (SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relowner = runtime_oid)
        OR EXISTS (SELECT FROM pg_database WHERE datname = current_database() AND datdba = runtime_oid) THEN
        RAISE EXCEPTION 'nvhub_runtime must be a dedicated login without elevated privileges, memberships or ownership';
    END IF;

    EXECUTE format('GRANT CONNECT ON DATABASE %I TO nvhub_runtime', current_database());
END $$;

GRANT USAGE ON SCHEMA public TO nvhub_runtime;
REVOKE CREATE ON SCHEMA public FROM nvhub_runtime;

REVOKE ALL PRIVILEGES ON TABLE public."user", public.session, public.account, public.verification,
    public.organization, public.member, public.invitation, public.organization_feature, public.audit_log,
    public.client, public.task, public.task_note, public.publication, public.two_factor, public.rate_limit,
    public.approval_rate_limit, public.personal_event, public._prisma_migrations FROM nvhub_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public."user", public.session, public.account, public.verification,
    public.organization, public.member, public.invitation, public.organization_feature, public.client,
    public.task, public.task_note, public.publication, public.two_factor, public.rate_limit,
    public.approval_rate_limit TO nvhub_runtime;
GRANT SELECT, INSERT ON TABLE public.audit_log TO nvhub_runtime;
GRANT SELECT, INSERT ON TABLE public.personal_event TO nvhub_runtime;

DO $$ BEGIN
    IF has_schema_privilege('nvhub_runtime', 'public', 'CREATE')
        OR has_table_privilege('nvhub_runtime', 'public.audit_log', 'UPDATE,DELETE,TRUNCATE,TRIGGER')
        OR has_table_privilege('nvhub_runtime', 'public.personal_event', 'UPDATE,DELETE,TRUNCATE,TRIGGER')
        OR has_table_privilege('nvhub_runtime', 'public._prisma_migrations', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER') THEN
        RAISE EXCEPTION 'Remove inherited runtime privileges before continuing';
    END IF;
END $$;

COMMIT;
