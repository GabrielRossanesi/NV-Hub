BEGIN;

-- CreateTable
CREATE TABLE "task_template" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_schedule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "clientId" TEXT,
    "authorId" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "nextDate" DATE,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "issue" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_template_run" (
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "templateId" TEXT NOT NULL,
    "taskCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_template_run_pkey" PRIMARY KEY ("organizationId","key")
);

-- CreateIndex
CREATE INDEX "task_template_organizationId_archivedAt_idx" ON "task_template"("organizationId", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "task_template_id_organizationId_key" ON "task_template"("id", "organizationId");

-- CreateIndex
CREATE INDEX "task_schedule_paused_nextDate_idx" ON "task_schedule"("paused", "nextDate");

-- CreateIndex
CREATE INDEX "task_schedule_organizationId_templateId_idx" ON "task_schedule"("organizationId", "templateId");

-- CreateIndex
CREATE INDEX "task_schedule_clientId_organizationId_idx" ON "task_schedule"("clientId", "organizationId");

-- CreateIndex
CREATE INDEX "task_template_run_templateId_organizationId_idx" ON "task_template_run"("templateId", "organizationId");

-- AddForeignKey
ALTER TABLE "task_template" ADD CONSTRAINT "task_template_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_schedule" ADD CONSTRAINT "task_schedule_templateId_organizationId_fkey" FOREIGN KEY ("templateId", "organizationId") REFERENCES "task_template"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_schedule" ADD CONSTRAINT "task_schedule_clientId_organizationId_fkey" FOREIGN KEY ("clientId", "organizationId") REFERENCES "client"("id", "organizationId") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_template_run" ADD CONSTRAINT "task_template_run_templateId_organizationId_fkey" FOREIGN KEY ("templateId", "organizationId") REFERENCES "task_template"("id", "organizationId") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "task_template" ADD CONSTRAINT "task_template_steps_check" CHECK (
    CASE WHEN jsonb_typeof(steps) = 'array' THEN jsonb_array_length(steps) BETWEEN 1 AND 20 ELSE false END
);
ALTER TABLE "task_schedule" ADD CONSTRAINT "task_schedule_frequency_check" CHECK (frequency IN ('daily', 'weekly', 'monthly')),
    ADD CONSTRAINT "task_schedule_dates_check" CHECK (
        ("endDate" IS NULL OR "endDate" >= "startDate") AND
        ("nextDate" IS NULL OR ("nextDate" >= "startDate" AND ("endDate" IS NULL OR "nextDate" <= "endDate")))
    );
ALTER TABLE "task_template_run" ADD CONSTRAINT "task_template_run_count_check" CHECK ("taskCount" BETWEEN 1 AND 20);

-- Server-only tables: match the existing data-API deny policy and runtime roles.
DO $$
DECLARE table_name TEXT; api_roles TEXT; runtime_role TEXT;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO api_roles
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role', 'authenticator');
  FOREACH table_name IN ARRAY ARRAY['task_template', 'task_schedule', 'task_template_run'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC', table_name);
    EXECUTE format('CREATE POLICY nvhub_server_access ON public.%I TO PUBLIC USING (true) WITH CHECK (true)', table_name);
    IF api_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %s', table_name, api_roles);
      EXECUTE format('CREATE POLICY nvhub_data_api_block ON public.%I AS RESTRICTIVE TO %s USING (false) WITH CHECK (false)', table_name, api_roles);
    END IF;
    FOR runtime_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('nvhub_runtime', 'nvhub_homolog_runtime') LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO %I', table_name, runtime_role);
    END LOOP;
  END LOOP;
END $$;

COMMIT;
