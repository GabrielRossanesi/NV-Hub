BEGIN;

ALTER TABLE "task" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "publication" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "publication_decision" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "publicationId" TEXT NOT NULL,
  "clientId" TEXT,
  "revision" INTEGER,
  "decision" TEXT NOT NULL,
  "comment" TEXT,
  "channel" TEXT NOT NULL,
  "authorId" TEXT,
  "authorName" TEXT,
  "createdAt" TIMESTAMP(3),
  CONSTRAINT "publication_decision_publicationId_organizationId_fkey"
    FOREIGN KEY ("publicationId", "organizationId") REFERENCES "publication" ("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CHECK ("decision" IN ('approved', 'changes_requested', 'comment', 'legacy')),
  CHECK ("channel" IN ('portal', 'public', 'legacy')),
  CHECK ("channel" <> 'public' OR ("authorId" IS NULL AND "authorName" IS NULL))
);
CREATE INDEX "publication_decision_org_pub_client_date" ON "publication_decision" ("organizationId","publicationId","clientId","createdAt");
CREATE UNIQUE INDEX "publication_decision_one_result" ON "publication_decision" ("publicationId","revision")
  WHERE "revision" IS NOT NULL AND "decision" IN ('approved','changes_requested');

-- Preserve only known attributes. Older public events did not identify the client at decision time.
INSERT INTO "publication_decision" ("id","organizationId","publicationId","clientId","decision","comment","channel","authorId","authorName","createdAt")
SELECT 'event-' || a.id, p."organizationId", p.id,
  CASE WHEN a.action LIKE 'CLIENT_PORTAL_%' THEN a.details->>'clientId' END,
  CASE WHEN a.action LIKE '%CHANGES%' THEN 'changes_requested'
       WHEN a.action LIKE '%COMMENT' THEN 'comment' ELSE 'approved' END,
  a.details->>'comment', CASE WHEN a.action LIKE 'CLIENT_PORTAL_%' THEN 'portal' ELSE 'public' END,
  CASE WHEN a.action LIKE 'CLIENT_PORTAL_%' THEN a."userId" END,
  CASE WHEN a.action LIKE 'CLIENT_PORTAL_%' THEN a.details->>'author' END, a."createdAt"
FROM "audit_log" a JOIN "publication" p ON p.id = a.target AND a."organizationId" = p."organizationId"
WHERE a.action IN ('CLIENT_PORTAL_PUBLICATION_COMMENT','CLIENT_PORTAL_PUBLICATION_APPROVED','CLIENT_PORTAL_PUBLICATION_CHANGES',
                   'PUBLIC_APPROVAL_APPROVED_EXTERNAL','PUBLIC_APPROVAL_CHANGES_REQUESTED_EXTERNAL');

-- Do not infer the author or time of a recoverable field from a nearby log entry.
INSERT INTO "publication_decision" ("id","organizationId","publicationId","clientId","decision","comment","channel")
SELECT 'field-' || p.id,p."organizationId",p.id,p."clientId",'legacy',p."clientComments",'legacy'
FROM "publication" p WHERE p."clientComments" IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM "publication_decision" d WHERE d."publicationId" = p.id
  AND d."clientId" IS NOT DISTINCT FROM p."clientId" AND d."comment" = p."clientComments"
);

-- Invalid marker, never a bearer credential. Restoring a client must not resurrect old capabilities.
UPDATE "publication" p SET "approvalToken" = 'revoked_' || p.id
FROM "client" c WHERE p."clientId" = c.id AND p."organizationId" = c."organizationId"
AND (c.status = 'archived' OR c."archivedAt" IS NOT NULL);

-- One set-based revocation covers both client mutation paths, including older writers.
CREATE FUNCTION public.nvhub_revoke_client_approvals() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.publication
     SET "approvalToken" = 'revoked_' || id, "revision" = CASE WHEN status = 'pending_approval' THEN "revision" + 1 ELSE "revision" END, "updatedAt" = CURRENT_TIMESTAMP
   WHERE "organizationId" = NEW."organizationId" AND "clientId" = NEW.id
     AND "approvalToken" <> 'revoked_' || id;
  RETURN NEW;
END $$;
CREATE TRIGGER revoke_client_approvals AFTER UPDATE OF status, "archivedAt" ON "client"
FOR EACH ROW WHEN (NEW.status = 'archived' OR NEW."archivedAt" IS NOT NULL)
EXECUTE FUNCTION public.nvhub_revoke_client_approvals();

ALTER TABLE "publication_decision" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "publication_decision" FROM PUBLIC;
DO $$
DECLARE r TEXT;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','authenticator') LOOP
    EXECUTE format('REVOKE ALL ON public.publication_decision FROM %I', r);
  END LOOP;
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime','nvhub_homolog_runtime') LOOP
    EXECUTE format('REVOKE ALL ON public.publication_decision FROM %I', r);
    EXECUTE format('GRANT SELECT, INSERT ON public.publication_decision TO %I', r);
    EXECUTE format('CREATE POLICY %I ON public.publication_decision TO %I USING (true) WITH CHECK (true)', r, r);
  END LOOP;
END $$;
COMMIT;
