ALTER TABLE crawl_targets ADD COLUMN IF NOT EXISTS schedule_minutes integer;
ALTER TABLE crawl_targets ADD COLUMN IF NOT EXISTS next_run_at timestamptz;
ALTER TABLE crawl_targets ADD COLUMN IF NOT EXISTS last_run_at timestamptz;

CREATE INDEX IF NOT EXISTS crawl_targets_due_idx
  ON crawl_targets(next_run_at)
  WHERE enabled AND schedule_minutes IS NOT NULL;
