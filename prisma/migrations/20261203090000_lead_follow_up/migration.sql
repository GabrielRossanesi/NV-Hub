BEGIN;

ALTER TABLE "captured_lead"
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'new',
  ADD COLUMN "assignedUserId" TEXT,
  ADD COLUMN "nextAction" TEXT,
  ADD COLUMN "nextActionDate" DATE,
  ADD COLUMN "lastContactAt" TIMESTAMP(3),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "captured_lead_assignedUserId_fkey" FOREIGN KEY ("assignedUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "captured_lead_status_check" CHECK ("status" IN ('new','in_progress','qualified','won','lost')),
  ADD CONSTRAINT "captured_lead_next_action_check" CHECK (
    ("nextAction" IS NULL AND "nextActionDate" IS NULL) OR
    ("nextAction" IS NOT NULL AND "nextActionDate" IS NOT NULL AND "status" IN ('new','in_progress','qualified'))
  );

CREATE UNIQUE INDEX "captured_lead_id_organizationId_key" ON "captured_lead"("id","organizationId");
CREATE INDEX "captured_lead_organizationId_status_nextActionDate_idx" ON "captured_lead"("organizationId","status","nextActionDate");
CREATE INDEX "captured_lead_organizationId_assignedUserId_idx" ON "captured_lead"("organizationId","assignedUserId");

CREATE TABLE "lead_activity" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "leadId" TEXT NOT NULL,
  "actorName" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "detail" TEXT NOT NULL,
  "channel" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "lead_activity_leadId_organizationId_fkey" FOREIGN KEY ("leadId","organizationId") REFERENCES "captured_lead"("id","organizationId") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "lead_activity_kind_check" CHECK (
    ("kind" = 'update' AND "channel" IS NULL) OR
    ("kind" = 'contact' AND "channel" IS NOT NULL AND "channel" IN ('whatsapp','phone','email','other'))
  )
);
CREATE INDEX "lead_activity_organizationId_leadId_createdAt_id_idx" ON "lead_activity"("organizationId","leadId","createdAt","id");

ALTER TABLE "lead_activity" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE "lead_activity" FROM PUBLIC;
CREATE POLICY nvhub_server_access ON "lead_activity" TO PUBLIC USING (true) WITH CHECK (true);
DO $$
DECLARE api_roles TEXT; runtime_role TEXT;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');
  IF api_roles IS NOT NULL THEN
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.lead_activity FROM %s', api_roles);
    EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.lead_activity AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', api_roles);
  END IF;
  FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
    EXECUTE format('GRANT SELECT, INSERT ON TABLE public.lead_activity TO %I', runtime_role);
  END LOOP;
END $$;

COMMIT;
