BEGIN;

ALTER TABLE "task_template" ADD COLUMN "serviceId" TEXT;
CREATE INDEX "task_template_organizationId_serviceId_idx" ON "task_template"("organizationId", "serviceId");
ALTER TABLE "task_template" ADD CONSTRAINT "task_template_serviceId_organizationId_fkey"
    FOREIGN KEY ("serviceId", "organizationId") REFERENCES "company_service"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

COMMIT;
