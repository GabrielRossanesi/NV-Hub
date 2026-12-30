BEGIN;
CREATE TABLE public.write_intent (
  "organizationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  operation TEXT NOT NULL,
  key UUID NOT NULL,
  fingerprint TEXT NOT NULL,
  "resultId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("organizationId", "userId", operation, key)
);
ALTER TABLE public.write_intent ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.write_intent FROM PUBLIC;
DO $$
DECLARE r TEXT;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN
    ('anon','authenticated','service_role','authenticator','nvhub_runtime','nvhub_homolog_runtime') LOOP
    EXECUTE format('REVOKE ALL ON public.write_intent FROM %I', r);
    IF r IN ('nvhub_runtime','nvhub_homolog_runtime') THEN
      EXECUTE format('GRANT SELECT, INSERT ON public.write_intent TO %I', r);
      EXECUTE format('CREATE POLICY %I ON public.write_intent TO %I USING (true) WITH CHECK (true)', r, r);
    END IF;
  END LOOP;
END $$;
COMMIT;
