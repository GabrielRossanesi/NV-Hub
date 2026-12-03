BEGIN;
ALTER TABLE "member" ADD COLUMN "workspaceState" JSONB;
ALTER TABLE "client" ADD COLUMN "portalTokenHash" TEXT, ADD COLUMN "portalExpiresAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "client_portalTokenHash_key" ON "client"("portalTokenHash");
COMMIT;
