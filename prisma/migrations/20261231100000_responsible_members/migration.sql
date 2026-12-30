-- Legacy names stay unbound until explicitly assigned. No guesses for homonyms.
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE "client" ADD COLUMN "responsibleUserId" TEXT,
  ADD CONSTRAINT "client_responsible_member_fk" FOREIGN KEY ("organizationId", "responsibleUserId")
  REFERENCES "member" ("organizationId", "userId") ON DELETE SET NULL ("responsibleUserId");
ALTER TABLE "publication" ADD COLUMN "responsibleUserId" TEXT,
  ADD CONSTRAINT "publication_responsible_member_fk" FOREIGN KEY ("organizationId", "responsibleUserId")
  REFERENCES "member" ("organizationId", "userId") ON DELETE SET NULL ("responsibleUserId");
COMMIT;
