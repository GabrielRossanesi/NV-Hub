-- Synthetic pre-migration data, only in the disposable integrity lab.
SELECT id FROM etapa1_lab.identity;
INSERT INTO "user"(id,name,email,"emailVerified","updatedAt")
SELECT id, name, id || '@example.invalid', true, now() FROM (VALUES
 ('ra','Rosa'),('rb','Rosa'),('ra1','Dani'),('ra2','Dani'),('rb2','Externo'),
 ('later','Novo'),('paused','Inativo'),('name1','Lia'),('name2',' lia ')
) AS names(id,name);
INSERT INTO member(id,"organizationId","userId",role,"createdAt","updatedAt","disabledAt")
SELECT id, CASE WHEN id IN ('rb','rb2') THEN 'legacy-b' ELSE 'legacy-a' END, id, 'admin',
 CASE WHEN id='later' THEN timestamp '2025-01-01' ELSE timestamp '2021-01-01' END, now(),
 CASE WHEN id IN ('paused','name2') THEN now() END FROM "user"
 WHERE id IN ('ra','rb','ra1','ra2','rb2','later','paused','name1','name2');

UPDATE client SET "responsibleUser"='Rosa' WHERE id IN ('old-ca','old-cb');
INSERT INTO publication(id,"organizationId","responsibleUser",caption,"approvalToken",platform,"scheduledDate",status,"archivedAt","createdAt","updatedAt")
SELECT 'prior-'||i,'legacy-a',CASE i WHEN 1 THEN 'Dani' WHEN 2 THEN 'Externo' WHEN 3 THEN 'Novo'
 WHEN 4 THEN 'Inativo' WHEN 5 THEN 'Lia' WHEN 6 THEN 'Dani' ELSE 'Rosa' END,
 'Anterior '||i,'prior-token-'||i,'instagram','2032-01-05',
 CASE WHEN i=6 OR i>=12 THEN 'archived' ELSE 'approved' END,
 CASE WHEN i>=10 THEN timestamp '2025-03-01' END, timestamp '2024-01-01',timestamp '2024-01-01'
FROM generate_series(1,39) i;
INSERT INTO publication(id,"organizationId","responsibleUser",caption,"approvalToken",platform,"scheduledDate",status,"updatedAt")
VALUES ('foreign-prior','legacy-b','Somente B','Outro','foreign-prior','instagram','2032-01-05','approved',now());
