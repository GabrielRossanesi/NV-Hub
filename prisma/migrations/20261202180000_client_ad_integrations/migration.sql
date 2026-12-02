BEGIN;

-- CreateTable
CREATE TABLE "ad_connection" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "credentials" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "accountName" TEXT,
    "currency" TEXT,
    "timezone" TEXT,
    "budget" DECIMAL(18,2),
    "amountDue" DECIMAL(18,2),
    "periodStart" TEXT,
    "periodEnd" TEXT,
    "lastSyncAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ad_connection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_campaign" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "spend" DECIMAL(18,6) NOT NULL,
    "impressions" BIGINT NOT NULL,
    "clicks" BIGINT NOT NULL,
    "conversions" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "ad_campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_intake" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lead_intake_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "captured_lead" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "source" TEXT,
    "medium" TEXT,
    "campaign" TEXT,
    "campaignId" TEXT,
    "content" TEXT,
    "term" TEXT,
    "gclid" TEXT,
    "fbclid" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "captured_lead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ad_connection_organizationId_clientId_idx" ON "ad_connection"("organizationId", "clientId");

-- CreateIndex
CREATE UNIQUE INDEX "ad_connection_organizationId_clientId_provider_accountId_key" ON "ad_connection"("organizationId", "clientId", "provider", "accountId");
CREATE UNIQUE INDEX "ad_connection_organizationId_provider_accountId_key" ON "ad_connection"("organizationId", "provider", "accountId");

-- CreateIndex
CREATE UNIQUE INDEX "ad_campaign_connectionId_externalId_key" ON "ad_campaign"("connectionId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "lead_intake_keyHash_key" ON "lead_intake"("keyHash");

-- CreateIndex
CREATE UNIQUE INDEX "lead_intake_clientId_organizationId_key" ON "lead_intake"("clientId", "organizationId");

-- CreateIndex
CREATE INDEX "captured_lead_organizationId_clientId_createdAt_idx" ON "captured_lead"("organizationId", "clientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "captured_lead_organizationId_clientId_externalId_key" ON "captured_lead"("organizationId", "clientId", "externalId");

-- AddForeignKey
ALTER TABLE "ad_connection" ADD CONSTRAINT "ad_connection_clientId_organizationId_fkey" FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_campaign" ADD CONSTRAINT "ad_campaign_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ad_connection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_intake" ADD CONSTRAINT "lead_intake_clientId_organizationId_fkey" FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "captured_lead" ADD CONSTRAINT "captured_lead_clientId_organizationId_fkey" FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ad_connection" ADD CONSTRAINT "ad_connection_provider_check" CHECK (provider IN ('google', 'meta')),
  ADD CONSTRAINT "ad_connection_budget_check" CHECK (budget IS NULL OR budget >= 0);
ALTER TABLE "ad_campaign" ADD CONSTRAINT "ad_campaign_metrics_check" CHECK (spend >= 0 AND clicks >= 0 AND impressions >= 0 AND conversions >= 0);

-- Server-only tables: match the existing data-API deny policy and runtime roles.
DO $$
DECLARE table_name TEXT; api_roles TEXT; runtime_role TEXT;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');
  FOREACH table_name IN ARRAY ARRAY['ad_connection', 'ad_campaign', 'lead_intake', 'captured_lead'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', table_name);
    EXECUTE format('CREATE POLICY nvhub_server_access ON public.%I TO PUBLIC USING (true) WITH CHECK (true)', table_name);
    IF api_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %s', table_name, api_roles);
      EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.%I AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', table_name, api_roles);
    END IF;
    FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO %I', table_name, runtime_role);
    END LOOP;
  END LOOP;
END $$;

COMMIT;
