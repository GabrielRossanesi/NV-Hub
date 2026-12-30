-- Keep the original display names, including archived records.
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE "client" ADD COLUMN "responsibleUserId" TEXT,
  ADD CONSTRAINT "client_responsible_member_fk" FOREIGN KEY ("organizationId", "responsibleUserId")
  REFERENCES "member" ("organizationId", "userId") ON DELETE SET NULL ("responsibleUserId");
ALTER TABLE "publication" ADD COLUMN "responsibleUserId" TEXT,
  ADD CONSTRAINT "publication_responsible_member_fk" FOREIGN KEY ("organizationId", "responsibleUserId")
  REFERENCES "member" ("organizationId", "userId") ON DELETE SET NULL ("responsibleUserId");
-- One snapshot for both tables. Count even disabled namesakes, but only
-- accept an exact match to an active member already present at creation.
-- Normalization can veto a match, never establish one.
WITH candidates AS (
  SELECT m."organizationId", m."userId", m."createdAt", u.name,
         m."disabledAt" IS NULL AND u."disabledAt" IS NULL AND NOT u."portalOnly" AS active,
         count(*) OVER (
           PARTITION BY m."organizationId", lower(btrim(regexp_replace(normalize(u.name), '[[:space:]]+', ' ', 'g')))
         ) AS matches
  FROM public.member m JOIN public."user" u ON u.id = m."userId"
), eligible AS MATERIALIZED (
  SELECT * FROM candidates WHERE active AND matches = 1 AND name ~ '[^[:space:]]'
), linked_clients AS (
  UPDATE public.client c SET "responsibleUserId" = m."userId" FROM eligible m
  WHERE c."organizationId" = m."organizationId" AND c."responsibleUser" = m.name
    AND c."responsibleUserId" IS NULL AND m."createdAt" <= c."createdAt"
)
UPDATE public.publication p SET "responsibleUserId" = m."userId" FROM eligible m
WHERE p."organizationId" = m."organizationId" AND p."responsibleUser" = m.name
  AND p."responsibleUserId" IS NULL AND m."createdAt" <= p."createdAt";
COMMIT;
