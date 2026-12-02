BEGIN;
ALTER TABLE "user" ADD COLUMN "phone" TEXT,
  ADD COLUMN "preferences" JSONB,
  ADD COLUMN "profileVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "session" ADD COLUMN "supportOrganizationId" TEXT,
  ADD COLUMN "supportPreviousOrganizationId" TEXT;
ALTER TABLE "member" ADD COLUMN "disabledAt" TIMESTAMP(3),
  ADD COLUMN "permissionOverrides" JSONB,
  ADD COLUMN "permissionLocks" JSONB,
  ADD COLUMN "delegations" JSONB,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "personal_event" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "personal_event_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "personal_event_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "personal_event_userId_createdAt_id_idx" ON "personal_event"("userId", "createdAt", "id");
ALTER TABLE "audit_log" ADD COLUMN "details" JSONB;
ALTER TABLE "user" ADD COLUMN "disabledAt" TIMESTAMP(3);
ALTER TABLE "personal_event" ADD COLUMN "details" JSONB;

-- Keep personal security events out of the public data API, matching existing tables.
ALTER TABLE public.personal_event ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.personal_event FROM PUBLIC;
CREATE POLICY nvhub_server_access ON public.personal_event TO PUBLIC USING (true) WITH CHECK (true);
DO $$
DECLARE api_roles TEXT; runtime_role TEXT;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');
  IF api_roles IS NOT NULL THEN
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.personal_event FROM %s', api_roles);
    EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.personal_event AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', api_roles);
  END IF;
  FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
    EXECUTE format('GRANT SELECT, INSERT ON TABLE public.personal_event TO %I', runtime_role);
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER ON TABLE public.personal_event FROM %I', runtime_role);
  END LOOP;
END $$;
COMMIT;
