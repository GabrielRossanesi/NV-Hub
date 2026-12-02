BEGIN;

ALTER TABLE "user" ADD COLUMN "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "session" ADD COLUMN "mfaVerified" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "organization" ADD COLUMN "metadata" TEXT;

-- Better Auth 1.7 identifies credential accounts by user ID.
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM "account" WHERE "providerId" = 'credential' GROUP BY "userId" HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'More than one credential account for a user. Review the affected records before migrating.';
    END IF;
END $$;
UPDATE "account" SET "accountId" = "userId" WHERE "providerId" = 'credential' AND "accountId" IS DISTINCT FROM "userId";

CREATE TABLE "two_factor" (
    "id" TEXT PRIMARY KEY,
    "secret" TEXT NOT NULL,
    "backupCodes" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verified" BOOLEAN NOT NULL DEFAULT true,
    "failedVerificationCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    CONSTRAINT "two_factor_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "two_factor_userId_idx" ON "two_factor"("userId");

CREATE TABLE "rate_limit" (
    "id" TEXT PRIMARY KEY,
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "lastRequest" BIGINT NOT NULL
);
CREATE UNIQUE INDEX "rate_limit_key_key" ON "rate_limit"("key");
CREATE INDEX "rate_limit_lastRequest_idx" ON "rate_limit"("lastRequest");

CREATE TABLE "approval_rate_limit" (
    "key" TEXT PRIMARY KEY,
    "count" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "approval_rate_limit_resetAt_idx" ON "approval_rate_limit"("resetAt");

CREATE UNIQUE INDEX "client_id_organizationId_key" ON "client"("id", "organizationId");
CREATE UNIQUE INDEX "task_id_organizationId_key" ON "task"("id", "organizationId");

ALTER TABLE "task" ADD CONSTRAINT "task_clientId_organizationId_fkey"
    FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "publication" ADD CONSTRAINT "publication_clientId_organizationId_fkey"
    FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "task_note" ADD CONSTRAINT "task_note_taskId_organizationId_fkey"
    FOREIGN KEY ("taskId", "organizationId") REFERENCES "task"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "task" DROP CONSTRAINT "task_clientId_fkey";
ALTER TABLE "publication" DROP CONSTRAINT "publication_clientId_fkey";
ALTER TABLE "task_note" DROP CONSTRAINT "task_note_taskId_fkey";

-- The audit retains the original actor and organization IDs after deletion.
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_userId_fkey";
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_organizationId_fkey";

-- Revoke previously issued links without changing any publication decision.
UPDATE "publication" SET "approvalToken" = 'revoked_' || gen_random_uuid()::text;

DO $$
DECLARE
    table_name text;
    api_roles text;
    runtime_role text;
BEGIN
    SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');

    FOREACH table_name IN ARRAY ARRAY['user', 'session', 'account', 'verification',
        'organization', 'member', 'invitation', 'organization_feature', 'audit_log',
        'client', 'task', 'task_note', 'publication', 'two_factor', 'rate_limit', 'approval_rate_limit']
    LOOP
        EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', table_name);
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
        EXECUTE format('CREATE POLICY nvhub_server_access ON public.%I TO PUBLIC USING (true) WITH CHECK (true)', table_name);
        IF api_roles IS NOT NULL THEN
            EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %s', table_name, api_roles);
            EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.%I AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', table_name, api_roles);
        END IF;
    END LOOP;

    -- Supabase can give API roles privileges on the migration history too.
    IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
        EXECUTE 'REVOKE ALL PRIVILEGES ON TABLE public._prisma_migrations FROM PUBLIC';
        IF api_roles IS NOT NULL THEN
            EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public._prisma_migrations FROM %s', api_roles);
        END IF;
    END IF;

    FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.two_factor, public.rate_limit, public.approval_rate_limit TO %I', runtime_role);
        EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER ON TABLE public.audit_log FROM %I', runtime_role);
    END LOOP;
END $$;

COMMIT;
