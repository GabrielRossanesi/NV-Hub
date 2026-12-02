-- Preparada para homologação. Não executada pelo Prompt 01.
-- Um ator externo não deve ser atribuído a um usuário interno arbitrário.
ALTER TABLE "audit_log" ALTER COLUMN "userId" DROP NOT NULL;
