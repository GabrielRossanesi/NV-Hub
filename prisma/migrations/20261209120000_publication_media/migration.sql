BEGIN;

CREATE UNIQUE INDEX "publication_id_organizationId_key" ON public.publication ("id", "organizationId");

CREATE TABLE public.publication_asset (
  "organizationId" TEXT NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "hash" TEXT NOT NULL CHECK ("hash" ~ '^[a-f0-9]{64}$'),
  "content" BYTEA NOT NULL,
  "bytes" INTEGER NOT NULL CHECK ("bytes" BETWEEN 1 AND 512000 AND "bytes" = octet_length("content")),
  "width" INTEGER NOT NULL CHECK ("width" BETWEEN 1 AND 1920),
  "height" INTEGER NOT NULL CHECK ("height" BETWEEN 1 AND 1920),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "touchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("organizationId", "hash")
);

CREATE TABLE public.publication_media (
  "publicationId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "position" INTEGER NOT NULL CHECK ("position" BETWEEN 0 AND 11),
  "assetHash" TEXT NOT NULL,
  "source" TEXT NOT NULL CHECK ("source" IN ('upload', 'external_url')),
  "name" TEXT,
  "originalBytes" INTEGER CHECK ("originalBytes" BETWEEN 1 AND 20971520),
  PRIMARY KEY ("publicationId", "position"),
  FOREIGN KEY ("publicationId", "organizationId") REFERENCES public.publication(id, "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("organizationId", "assetHash") REFERENCES public.publication_asset("organizationId", "hash") ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE public.publication_media_draft (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL REFERENCES public.organization(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL,
  "assetHash" TEXT NOT NULL,
  "source" TEXT NOT NULL CHECK ("source" IN ('upload', 'external_url')),
  "originalUrl" TEXT,
  "name" TEXT,
  "originalBytes" INTEGER CHECK ("originalBytes" BETWEEN 1 AND 20971520),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  FOREIGN KEY ("organizationId", "assetHash") REFERENCES public.publication_asset("organizationId", "hash") ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED
);

CREATE INDEX "publication_asset_organizationId_touchedAt_idx" ON public.publication_asset ("organizationId", "touchedAt");
CREATE INDEX "publication_media_organizationId_assetHash_idx" ON public.publication_media ("organizationId", "assetHash");
CREATE INDEX "publication_media_draft_organizationId_assetHash_idx" ON public.publication_media_draft ("organizationId", "assetHash");
CREATE INDEX "publication_media_draft_organizationId_expiresAt_idx" ON public.publication_media_draft ("organizationId", "expiresAt");

DO $$
DECLARE table_name TEXT; api_roles TEXT; runtime_role TEXT;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');
  FOREACH table_name IN ARRAY ARRAY['publication_asset', 'publication_media', 'publication_media_draft'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', table_name);
    EXECUTE format('CREATE POLICY nvhub_server_access ON public.%I USING (true) WITH CHECK (true)', table_name);
    IF api_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %s', table_name, api_roles);
      EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.%I AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', table_name, api_roles);
    END IF;
    FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO %I', table_name, runtime_role);
      IF table_name <> 'publication_asset' THEN
        EXECUTE format('GRANT DELETE ON TABLE public.%I TO %I', table_name, runtime_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
