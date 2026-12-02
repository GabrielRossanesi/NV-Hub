-- Somente metadados e marcador; sem hashes, dados de aplicacoes ou migrations.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT jsonb_build_object('status','bootstrap-catalog-collected','at',clock_timestamp(),
  'instance',(SELECT to_jsonb(i) FROM nvhub_homologacao_control.inspect_instance() i),
  'database',jsonb_build_object('name',current_database(),'owner',(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()),
    'provenance',(SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database())),
  'marker',(SELECT jsonb_agg(to_jsonb(i)) FROM nvhub_homologacao_control.identity i),
  'publicRelations',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'),
  'roles',(SELECT jsonb_agg(jsonb_build_object('name',r.rolname,'login',r.rolcanlogin,'provenance',shobj_description(r.oid,'pg_authid'),
    'superuser',r.rolsuper,'createDatabase',r.rolcreatedb,'createRole',r.rolcreaterole,
    'replication',r.rolreplication,'bypassRls',r.rolbypassrls,'inherit',r.rolinherit,'connectionLimit',r.rolconnlimit,
    'memberOfOtherRoles',EXISTS(SELECT 1 FROM pg_auth_members a WHERE a.member=r.oid),
    'hasMembers',EXISTS(SELECT 1 FROM pg_auth_members a WHERE a.roleid=r.oid),
    'scramPasswordStored',EXISTS(SELECT 1 FROM pg_authid a WHERE a.oid=r.oid AND a.rolpassword LIKE 'SCRAM-SHA-256$%'),
    'publicSchemaCreate',has_schema_privilege(r.oid,'public','CREATE'),
    'controlSchemaCreate',has_schema_privilege(r.oid,'nvhub_homologacao_control','CREATE'),
    'markerWrite',has_table_privilege(r.oid,'nvhub_homologacao_control.identity','INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER'),
    'databaseCreateOrTemp',has_database_privilege(r.oid,current_database(),'CREATE,TEMP')
  ) ORDER BY r.rolname) FROM pg_roles r WHERE r.rolname IN ('nvhub_homolog_runtime','nvhub_homolog_migrator')),
  'existingDatabases',(SELECT jsonb_agg(jsonb_build_object('name',datname,'owner',pg_get_userbyid(datdba),'oid',oid::text,
    'encoding',pg_encoding_to_char(encoding),'allowConnections',datallowconn,'template',datistemplate,
    'collation',datcollate,'ctype',datctype,'connectionLimit',datconnlimit,
    'aclDigest',md5(COALESCE(datacl::text,'NULL')),
    'settingsDigest',(SELECT md5(COALESCE(string_agg(s.setrole::text || ':' || s.setconfig::text,'|' ORDER BY s.setrole),'')) FROM pg_db_role_setting s WHERE s.setdatabase=pg_database.oid)
  ) ORDER BY datname) FROM pg_database WHERE datname <> 'nvhub_homologacao'),
  'hbaRules',(SELECT jsonb_agg(jsonb_build_object('order',rule_number,'type',type,'databases',database,'roles',user_name,
    'address',address,'netmask',netmask,'method',auth_method,'hasError',error IS NOT NULL) ORDER BY rule_number) FROM pg_hba_file_rules));
ROLLBACK;
