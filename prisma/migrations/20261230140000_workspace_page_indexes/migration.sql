-- Keep the ordered first page indexable within a single organization.
-- No data rewrite or runtime grants. Abort promptly if a writer holds the table.
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE INDEX "client_workspace_page" ON "client" ("organizationId", "createdAt" DESC, "id" DESC);
CREATE INDEX "task_workspace_page" ON "task" ("organizationId", "createdAt" DESC, "id" DESC);
CREATE INDEX "publication_workspace_page" ON "publication" ("organizationId", "createdAt" DESC, "id" DESC);
COMMIT;
