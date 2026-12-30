-- Inserir imediatamente antes da migration de revisão.
SELECT id FROM etapa1_lab.identity;
INSERT INTO organization(id,name,slug,"updatedAt") VALUES
  ('legacy-a','Fictícia A','legacy-a',now()),('legacy-b','Fictícia B','legacy-b',now());
INSERT INTO client(id,"organizationId","companyName","updatedAt",status) VALUES
  ('old-ca','legacy-a','Cliente A',now(),'active'), ('old-cb','legacy-b','Cliente B',now(),'archived');
INSERT INTO task(id,"organizationId",title,status,"completedAt","updatedAt")
  VALUES ('old-task','legacy-a','Anterior','completed','2026-01-01',now());
INSERT INTO publication(id,"organizationId","clientId","clientComments","approvalToken",caption,"scheduledDate","responsibleUser",platform,"updatedAt",status)
VALUES ('old-pa','legacy-a','old-ca','Texto do portal','before-a','A','2026-01-01','','instagram',now(),'changes_requested'),
       ('old-pb','legacy-b','old-cb','Texto sem autoria','before-b','B','2026-01-01','','instagram',now(),'pending_approval');
INSERT INTO audit_log(id,action,target,"organizationId","userId","createdAt",details) VALUES
 ('old-portal','CLIENT_PORTAL_PUBLICATION_CHANGES','old-pa','legacy-a','previous-user','2026-01-02',
  '{"clientId":"old-ca","comment":"Texto do portal","author":"Autor QA"}'),
 ('old-public','PUBLIC_APPROVAL_CHANGES_REQUESTED_EXTERNAL','old-pb','legacy-b',null,'2026-01-03',null),
 ('mismatch','CLIENT_PORTAL_PUBLICATION_COMMENT','old-pa','legacy-b',null,now(),'{"comment":"Não importar"}');
