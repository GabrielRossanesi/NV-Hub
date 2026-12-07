BEGIN;

ALTER TABLE "user" ADD COLUMN "portalOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "client" ADD COLUMN "portalEnabled" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "portalStages" JSONB;
ALTER TABLE "client_service" ADD COLUMN "portalModule" TEXT, ADD COLUMN "startsOn" DATE,
    ADD COLUMN "endsOn" DATE, ADD COLUMN "portalPaused" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "portalUrl" TEXT,
    ADD CONSTRAINT "client_service_portal_dates_check" CHECK ("endsOn" IS NULL OR "startsOn" IS NULL OR "endsOn" >= "startsOn");
ALTER TABLE "captured_lead" ADD COLUMN "firstContactAt" TIMESTAMP(3), ADD COLUMN "portalStage" TEXT,
    ADD COLUMN "quality" TEXT, ADD COLUMN "lossReason" TEXT, ADD COLUMN "saleValue" DECIMAL(18,2), ADD COLUMN "convertedAt" TIMESTAMP(3);
ALTER TABLE "lead_activity" ADD COLUMN "visibleInPortal" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "publication_organizationId_clientId_scheduledDate_idx" ON "publication" ("organizationId", "clientId", "scheduledDate");

CREATE TABLE "client_portal_access" (
    "id" TEXT PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "userId" TEXT REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "permissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "inviteHash" TEXT UNIQUE,
    "inviteExpiresAt" TIMESTAMP(3),
    "lastAccessAt" TIMESTAMP(3),
    "notifications" BOOLEAN NOT NULL DEFAULT true,
    "notificationsSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
    CHECK ("status" IN ('pending', 'active', 'disabled', 'revoked')),
    CHECK (("inviteHash" IS NULL) = ("inviteExpiresAt" IS NULL)),
    CHECK ("status" NOT IN ('active', 'disabled') OR "userId" IS NOT NULL)
);
CREATE UNIQUE INDEX "client_portal_access_organizationId_clientId_email_key" ON "client_portal_access" ("organizationId", "clientId", "email");
CREATE INDEX "client_portal_access_userId_status_idx" ON "client_portal_access" ("userId", "status");

CREATE TABLE "client_portal_brand" (
    "organizationId" TEXT PRIMARY KEY REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "name" TEXT, "logo" TEXT, "primary" TEXT, "secondary" TEXT, "contact" TEXT,
    "showSignature" BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE "client_portal_report" (
    "id" TEXT PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "title" TEXT NOT NULL, "body" TEXT NOT NULL,
    "periodStart" DATE NOT NULL, "periodEnd" DATE NOT NULL,
    "modules" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),
    FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
    CHECK ("periodEnd" >= "periodStart")
);
CREATE INDEX "client_portal_report_organizationId_clientId_createdAt_idx" ON "client_portal_report" ("organizationId", "clientId", "createdAt");

DO $$
DECLARE table_name TEXT; api_roles TEXT; runtime_role TEXT;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');
  FOREACH table_name IN ARRAY ARRAY['client_portal_access', 'client_portal_brand', 'client_portal_report'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', table_name);
    EXECUTE format('CREATE POLICY nvhub_server_access ON public.%I USING (true) WITH CHECK (true)', table_name);
    IF api_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %s', table_name, api_roles);
      EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.%I AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', table_name, api_roles);
    END IF;
    FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO %I', table_name, runtime_role);
    END LOOP;
  END LOOP;
  FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
    EXECUTE format('GRANT UPDATE ("portalModule", "startsOn", "endsOn", "portalPaused", "portalUrl") ON TABLE public.client_service TO %I', runtime_role);
  END LOOP;
END $$;

COMMIT;
