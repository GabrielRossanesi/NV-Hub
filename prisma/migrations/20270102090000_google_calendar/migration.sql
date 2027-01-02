BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE public.calendar_account (
 "userId" text PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE ON UPDATE CASCADE,
 secret text, pending text
);
CREATE TABLE public.calendar_space (
 "organizationId" text NOT NULL, "userId" text NOT NULL REFERENCES public.calendar_account("userId") ON DELETE CASCADE ON UPDATE CASCADE,
 settings text NOT NULL, revision integer NOT NULL DEFAULT 0, "syncedAt" timestamp(3), status text NOT NULL DEFAULT 'pending',
 PRIMARY KEY ("organizationId","userId"),
 FOREIGN KEY ("organizationId","userId") REFERENCES public.member("organizationId","userId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "calendar_space_userId_idx" ON public.calendar_space ("userId");
CREATE TABLE public.calendar_event (
 id text PRIMARY KEY, "organizationId" text NOT NULL, "userId" text NOT NULL,
 calendar text NOT NULL, remote text NOT NULL, series text,
 "firstDay" text NOT NULL, "lastDay" text NOT NULL, title text NOT NULL, payload jsonb NOT NULL,
 FOREIGN KEY ("organizationId","userId") REFERENCES public.calendar_space("organizationId","userId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "calendar_event_organizationId_userId_calendar_remote_key" ON public.calendar_event ("organizationId","userId",calendar,remote);
CREATE INDEX "calendar_event_organizationId_userId_lastDay_firstDay_idx" ON public.calendar_event ("organizationId","userId","lastDay","firstDay");
CREATE TABLE public.calendar_job (
 "organizationId" text NOT NULL, "userId" text NOT NULL, "nextRun" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("organizationId","userId"),
 FOREIGN KEY ("organizationId","userId") REFERENCES public.calendar_space("organizationId","userId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "calendar_job_nextRun_idx" ON public.calendar_job ("nextRun");

-- Context is set with set_config(..., true) inside a transaction on the pool.
DO $ddl$
DECLARE t text; r text; guard text;
BEGIN
 FOREACH t IN ARRAY ARRAY['calendar_account','calendar_space','calendar_event','calendar_job'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
  guard := '"userId" = nullif(current_setting(''nvhub.calendar_uid'',true),'''')';
  IF t <> 'calendar_account' THEN
   guard := guard || ' AND "organizationId" = nullif(current_setting(''nvhub.calendar_org'',true),'''')';
  END IF;
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','authenticator','service_role','nvhub_runtime','nvhub_homolog_runtime') LOOP
   EXECUTE format('REVOKE ALL ON public.%I FROM %I',t,r);
   IF r IN ('nvhub_runtime','nvhub_homolog_runtime') THEN
    EXECUTE format('GRANT SELECT,INSERT,UPDATE ON public.%I TO %I',t,r);
    IF t IN ('calendar_account','calendar_event') THEN EXECUTE format('GRANT DELETE ON public.%I TO %I',t,r); END IF;
    EXECUTE format('CREATE POLICY %I ON public.%I TO %I USING (%s) WITH CHECK (%s)',r,t,r,guard,guard);
    IF t='calendar_job' THEN
     EXECUTE format('CREATE POLICY %I ON public.calendar_job FOR SELECT TO %I USING (current_setting(''nvhub.calendar_scheduler'',true)=''on'')',r||'_queue',r);
    END IF;
   END IF;
  END LOOP;
 END LOOP;
END $ddl$;
COMMIT;
