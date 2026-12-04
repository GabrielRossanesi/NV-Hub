BEGIN;

CREATE TABLE "company_service" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "company_service_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_service_name_check" CHECK (char_length("name") BETWEEN 2 AND 100 AND char_length("nameKey") >= 2)
);

CREATE TABLE "client_service" (
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "client_service_pkey" PRIMARY KEY ("organizationId", "clientId", "serviceId")
);

CREATE UNIQUE INDEX "company_service_id_organizationId_key" ON "company_service"("id", "organizationId");
CREATE UNIQUE INDEX "company_service_organizationId_nameKey_key" ON "company_service"("organizationId", "nameKey");
CREATE INDEX "client_service_organizationId_serviceId_idx" ON "client_service"("organizationId", "serviceId");

ALTER TABLE "company_service" ADD CONSTRAINT "company_service_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "client_service" ADD CONSTRAINT "client_service_clientId_organizationId_fkey"
    FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "client_service" ADD CONSTRAINT "client_service_serviceId_organizationId_fkey"
    FOREIGN KEY ("serviceId", "organizationId") REFERENCES "company_service"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

DO $$
DECLARE table_name TEXT; api_roles TEXT; runtime_role TEXT;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');
  FOREACH table_name IN ARRAY ARRAY['company_service', 'client_service'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', table_name);
    EXECUTE format('CREATE POLICY nvhub_server_access ON public.%I TO PUBLIC USING (true) WITH CHECK (true)', table_name);
    IF api_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %s', table_name, api_roles);
      EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.%I AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', table_name, api_roles);
    END IF;
    FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
      IF table_name = 'company_service' THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO %I', table_name, runtime_role);
      ELSE
        EXECUTE format('GRANT SELECT, INSERT, DELETE ON TABLE public.%I TO %I', table_name, runtime_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
