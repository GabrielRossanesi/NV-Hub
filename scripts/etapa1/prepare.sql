-- Usado só pelo serviço efêmero ou pela instância em memória recém-criada.
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname='public') OR
     (current_database() <> 'nvhub_ci_ephemeral' AND current_setting('nvhub.in_memory',true) IS DISTINCT FROM 'yes')
    THEN RAISE EXCEPTION 'Base de teste vazia obrigatória'; END IF;
END $$;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE ROLE authenticator;
CREATE ROLE nvhub_homolog_runtime LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD 'fixture-runtime-only';
CREATE SCHEMA etapa1_lab;
CREATE TABLE etapa1_lab.identity (id text PRIMARY KEY);
INSERT INTO etapa1_lab.identity VALUES ('synthetic-stage-one');
