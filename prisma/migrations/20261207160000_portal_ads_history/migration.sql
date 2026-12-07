BEGIN;

ALTER TABLE "ad_connection" ADD COLUMN "portalSyncAfter" TIMESTAMP(3), ADD COLUMN "portalSyncFailures" INTEGER NOT NULL DEFAULT 0;
CREATE INDEX "ad_connection_portalSyncAfter_id_idx" ON "ad_connection" ("portalSyncAfter", "id");

CREATE TABLE "ad_portal_snapshot" (
    "connectionId" TEXT NOT NULL REFERENCES "ad_connection"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "day" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "accountReach" BIGINT,
    "campaigns" JSONB NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("connectionId", "day")
);

DO $$
DECLARE api_roles TEXT; runtime_role TEXT;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');
  ALTER TABLE public.ad_portal_snapshot ENABLE ROW LEVEL SECURITY;
  REVOKE ALL PRIVILEGES ON TABLE public.ad_portal_snapshot FROM PUBLIC;
  CREATE POLICY nvhub_server_access ON public.ad_portal_snapshot USING (true) WITH CHECK (true);
  IF api_roles IS NOT NULL THEN
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.ad_portal_snapshot FROM %s', api_roles);
    EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.ad_portal_snapshot AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', api_roles);
  END IF;
  FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.ad_portal_snapshot TO %I', runtime_role);
  END LOOP;
END $$;

COMMIT;
