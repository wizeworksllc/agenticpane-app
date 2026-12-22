-- Makes the role the cloud connects as. Run as the server admin (agenticpane_owner); safe to run again.
DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agenticpane_app') THEN
    CREATE ROLE agenticpane_app LOGIN;
  END IF;
END
$do$;
ALTER ROLE agenticpane_app LOGIN PASSWORD :'app_password';
GRANT CONNECT, TEMPORARY ON DATABASE agenticpane TO agenticpane_app;
-- The cloud migrates itself at start (Better Auth and its own table), so it creates and owns its tables in this one schema.
GRANT USAGE, CREATE ON SCHEMA public TO agenticpane_app;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
