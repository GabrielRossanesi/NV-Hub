BEGIN;
SELECT id FROM etapa1_lab.identity;
DO $$
BEGIN
  IF (SELECT count(*) FROM publication_decision) <> 3 OR
     EXISTS (SELECT FROM publication_decision WHERE revision IS NOT NULL) OR
     NOT EXISTS (SELECT FROM publication_decision WHERE "publicationId"='old-pa' AND "authorId"='previous-user'
       AND "clientId"='old-ca' AND "authorName"='Autor QA' AND comment='Texto do portal' AND "createdAt"='2026-01-02'
       AND decision='changes_requested' AND channel='portal') OR
     NOT EXISTS (SELECT FROM publication_decision WHERE "publicationId"='old-pb' AND channel='public'
       AND "authorId" IS NULL AND "clientId" IS NULL AND comment IS NULL) OR
     NOT EXISTS (SELECT FROM publication_decision WHERE comment='Texto sem autoria' AND channel='legacy'
       AND "createdAt" IS NULL AND "authorId" IS NULL) OR
     NOT EXISTS (SELECT FROM task WHERE id='old-task' AND version=0 AND "completedAt"='2026-01-01') OR
     NOT EXISTS (SELECT FROM publication WHERE id='old-pa' AND revision=1 AND "approvalToken"='before-a'
       AND "clientComments"='Texto do portal' AND status='changes_requested') OR
     NOT EXISTS (SELECT FROM publication WHERE id='old-pb' AND "approvalToken"='revoked_old-pb') OR
     (SELECT count(*) FROM audit_log) <> 3
  THEN RAISE EXCEPTION 'Legado divergente'; END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='publication_decision'::regclass)
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','authenticator','service_role')
      AND has_table_privilege(rolname,'publication_decision','SELECT,INSERT,UPDATE,DELETE'))
    OR has_table_privilege('nvhub_homolog_runtime','publication_decision','UPDATE,DELETE,TRUNCATE')
    OR NOT has_table_privilege('nvhub_homolog_runtime','publication_decision','INSERT')
    OR NOT has_table_privilege('nvhub_homolog_runtime','publication_decision','SELECT')
  THEN RAISE EXCEPTION 'Grants ou RLS divergentes'; END IF;
END $$;

-- Privilégios das tabelas da base inicial, separados dos grants da migration em teste.
GRANT SELECT ON "user",session,organization,member,organization_feature,client,task,publication,task_note,audit_log
  TO nvhub_homolog_runtime;
GRANT INSERT, UPDATE ON client,task,publication TO nvhub_homolog_runtime;
-- FOR SHARE exige UPDATE em pelo menos uma coluna. O perfil de runtime do projeto
-- já prevê UPDATE nessas tabelas. Restringir o laboratório à coluna de timestamp.
GRANT UPDATE ("updatedAt") ON "user",session,organization,member TO nvhub_homolog_runtime;
GRANT SELECT ON captured_lead,ad_connection,ad_campaign,financial_title TO nvhub_homolog_runtime;
GRANT UPDATE ON captured_lead TO nvhub_homolog_runtime;
GRANT SELECT, INSERT ON lead_activity TO nvhub_homolog_runtime;
GRANT INSERT ON audit_log,task_note TO nvhub_homolog_runtime;
COMMIT;

BEGIN;
SET LOCAL ROLE nvhub_homolog_runtime;
DO $$
BEGIN
  IF NOT has_table_privilege(current_user,'write_intent','SELECT') OR NOT has_table_privilege(current_user,'write_intent','INSERT')
    OR has_table_privilege(current_user,'write_intent','UPDATE,DELETE,TRUNCATE')
    OR EXISTS(SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated','authenticator','service_role') AND has_table_privilege(rolname,'write_intent','SELECT,INSERT,UPDATE,DELETE'))
    THEN RAISE EXCEPTION 'Privilégios das intenções'; END IF;
  IF (SELECT count(*) FROM publication_decision) <> 3 THEN RAISE EXCEPTION 'Leitura runtime'; END IF;
  INSERT INTO publication_decision(id,"organizationId","publicationId",revision,decision,channel)
    VALUES ('positive','legacy-a','old-pa',2,'approved','public');
  BEGIN
    INSERT INTO publication_decision(id,"organizationId","publicationId",revision,decision,channel)
      VALUES ('dup','legacy-a','old-pa',2,'changes_requested','portal');
    RAISE EXCEPTION 'Decisão repetida aceita';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO publication_decision(id,"organizationId","publicationId",revision,decision,channel)
      VALUES ('cross','legacy-b','old-pa',3,'approved','public');
    RAISE EXCEPTION 'FK composta não aplicada';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO publication_decision(id,"organizationId","publicationId",revision,decision,channel,"authorId")
      VALUES ('bad-author','legacy-a','old-pa',3,'approved','public','fake');
    RAISE EXCEPTION 'Identidade pública indevida';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE client SET status='archived' WHERE id='old-ca';
  UPDATE client SET status='active' WHERE id='old-ca';
  IF NOT EXISTS (SELECT FROM publication WHERE id='old-pa' AND "approvalToken"='revoked_old-pa')
    THEN RAISE EXCEPTION 'Link reativado'; END IF;
END $$;
ROLLBACK;
-- Falha determinística, restrita aos dois alvos sintéticos de rollback.
-- Leitura pelo administrador. nextval não volta no rollback e comprova que o INSERT foi atingido.
CREATE SEQUENCE etapa1_lab.attempt;
GRANT USAGE ON SCHEMA etapa1_lab TO nvhub_homolog_runtime;
GRANT USAGE ON SEQUENCE etapa1_lab.attempt TO nvhub_homolog_runtime;
CREATE FUNCTION etapa1_lab.reject_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM nextval('etapa1_lab.attempt'); RAISE EXCEPTION 'fixture: audit failed'; END $$;
CREATE TRIGGER fixture_audit_failure BEFORE INSERT ON audit_log
  FOR EACH ROW WHEN (NEW.target IN ('rollback-publication','rollback-task'))
  EXECUTE FUNCTION etapa1_lab.reject_event();
