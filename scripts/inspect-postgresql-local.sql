-- SOMENTE LEITURA. Executar pelo wrapper PowerShell, com senha interativa.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
SET LOCAL lock_timeout = '3s';
SELECT jsonb_build_object(
  'inspectedAt', clock_timestamp(),
  'instance', jsonb_build_object(
    'version', current_setting('server_version'),
    'systemIdentifier', (SELECT system_identifier::text FROM pg_control_system()),
    'database', current_database(), 'role', current_user,
    'address', host(inet_server_addr()), 'port', inet_server_port(),
    'dataDirectory', current_setting('data_directory'),
    'configFile', current_setting('config_file'), 'hbaFile', current_setting('hba_file'),
    'listenAddresses', current_setting('listen_addresses'),
    'ssl', current_setting('ssl'), 'passwordEncryption', current_setting('password_encryption')
  ),
  'databases', (SELECT jsonb_agg(jsonb_build_object(
    'name', datname, 'owner', pg_get_userbyid(datdba), 'oid', oid::text,
    'encoding', pg_encoding_to_char(encoding), 'allowConnections', datallowconn,
    'collation', datcollate, 'ctype', datctype, 'connectionLimit', datconnlimit,
    'aclDigest', md5(COALESCE(datacl::text, 'NULL')),
    'settingsDigest', (SELECT md5(COALESCE(string_agg(s.setrole::text || ':' || s.setconfig::text, '|' ORDER BY s.setrole), '')) FROM pg_db_role_setting s WHERE s.setdatabase = pg_database.oid),
    'template', datistemplate, 'approximateBytes', pg_database_size(oid)
  ) ORDER BY datname) FROM pg_database),
  'roles', (SELECT jsonb_agg(jsonb_build_object(
    'name', rolname, 'superuser', rolsuper, 'createDatabase', rolcreatedb,
    'createRole', rolcreaterole, 'replication', rolreplication, 'bypassRls', rolbypassrls,
    'inherit', rolinherit, 'login', rolcanlogin, 'connectionLimit', rolconnlimit
  ) ORDER BY rolname) FROM pg_roles),
  'hbaRules', (SELECT jsonb_agg(jsonb_build_object(
    'order', rule_number, 'file', file_name, 'line', line_number,
    'type', type, 'databases', database, 'roles', user_name,
    'address', address, 'netmask', netmask, 'method', auth_method,
    'hasError', error IS NOT NULL
  ) ORDER BY rule_number NULLS LAST) FROM pg_hba_file_rules)
);
ROLLBACK;
