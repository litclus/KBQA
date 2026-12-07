-- Base roles used by the application. The API bootstrap re-applies the app
-- password from APP_DB_PASSWORD so this default only matters on first boot.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kb') THEN
    CREATE ROLE kb NOLOGIN;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'kbqa_app') THEN
    CREATE ROLE kbqa_app LOGIN NOINHERIT PASSWORD 'kbqa_app';
  END IF;
END $$;
