-- Attachments are stored in Postgres so the API and workers share one durable
-- store without a separate object-storage service.
CREATE TABLE IF NOT EXISTS attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kb_id uuid REFERENCES kbs(id) ON DELETE SET NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  sha256 text NOT NULL,
  purpose text,
  content bytea NOT NULL,
  text_content text,
  status text NOT NULL DEFAULT 'parsed',
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS attachments_user_created_idx
  ON attachments (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS attachments_kb_idx
  ON attachments (kb_id);
