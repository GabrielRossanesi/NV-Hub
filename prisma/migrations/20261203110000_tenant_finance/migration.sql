BEGIN;

-- CreateTable
CREATE TABLE "financial_title" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "counterparty" TEXT,
    "category" TEXT NOT NULL,
    "notes" TEXT,
    "amountCents" INTEGER NOT NULL,
    "settledCents" INTEGER NOT NULL DEFAULT 0,
    "dueDate" DATE NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "seriesId" TEXT,
    "seriesIndex" INTEGER,
    "seriesCount" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "financial_title_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_settlement" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "titleId" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "recordedBy" TEXT NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "reversalReason" TEXT,
    "reversedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_settlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "financial_title_organizationId_dueDate_idx" ON "financial_title"("organizationId", "dueDate");

-- CreateIndex
CREATE INDEX "financial_title_organizationId_clientId_idx" ON "financial_title"("organizationId", "clientId");

-- CreateIndex
CREATE UNIQUE INDEX "financial_title_id_organizationId_key" ON "financial_title"("id", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "financial_title_organizationId_seriesId_seriesIndex_key" ON "financial_title"("organizationId", "seriesId", "seriesIndex");

-- CreateIndex
CREATE INDEX "financial_settlement_organizationId_date_idx" ON "financial_settlement"("organizationId", "date");

-- CreateIndex
CREATE INDEX "financial_settlement_titleId_organizationId_idx" ON "financial_settlement"("titleId", "organizationId");

-- AddForeignKey
ALTER TABLE "financial_title" ADD CONSTRAINT "financial_title_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_title" ADD CONSTRAINT "financial_title_clientId_organizationId_fkey" FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_settlement" ADD CONSTRAINT "financial_settlement_titleId_organizationId_fkey" FOREIGN KEY ("titleId", "organizationId") REFERENCES "financial_title"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "financial_title"
  ADD CONSTRAINT "financial_title_kind_check" CHECK ("kind" IN ('receivable', 'payable')),
  ADD CONSTRAINT "financial_title_amount_check" CHECK ("amountCents" > 0 AND "settledCents" BETWEEN 0 AND "amountCents"),
  ADD CONSTRAINT "financial_title_cancel_check" CHECK (
    ("cancelledAt" IS NULL AND "cancelReason" IS NULL) OR
    ("cancelledAt" IS NOT NULL AND "cancelReason" IS NOT NULL AND "settledCents" = 0)
  ),
  ADD CONSTRAINT "financial_title_series_check" CHECK (
    ("seriesId" IS NULL AND "seriesIndex" IS NULL AND "seriesCount" IS NULL) OR
    ("seriesId" IS NOT NULL AND "seriesIndex" IS NOT NULL AND "seriesCount" IS NOT NULL AND
     "seriesCount" BETWEEN 2 AND 24 AND "seriesIndex" BETWEEN 1 AND "seriesCount")
  );

ALTER TABLE "financial_settlement"
  ADD CONSTRAINT "financial_settlement_amount_check" CHECK ("amountCents" > 0),
  ADD CONSTRAINT "financial_settlement_method_check" CHECK ("method" IN ('pix','transfer','boleto','card','cash','other')),
  ADD CONSTRAINT "financial_settlement_reversal_check" CHECK (
    ("reversedAt" IS NULL AND "reversalReason" IS NULL AND "reversedBy" IS NULL) OR
    ("reversedAt" IS NOT NULL AND "reversalReason" IS NOT NULL AND "reversedBy" IS NOT NULL)
  );

DO $$
DECLARE table_name TEXT; api_roles TEXT; runtime_role TEXT;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');
  FOREACH table_name IN ARRAY ARRAY['financial_title', 'financial_settlement'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', table_name);
    EXECUTE format('CREATE POLICY nvhub_server_access ON public.%I TO PUBLIC USING (true) WITH CHECK (true)', table_name);
    IF api_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %s', table_name, api_roles);
      EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.%I AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', table_name, api_roles);
    END IF;
    FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO %I', table_name, runtime_role);
    END LOOP;
  END LOOP;
END $$;

COMMIT;
