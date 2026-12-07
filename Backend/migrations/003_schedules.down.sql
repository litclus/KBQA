DROP INDEX IF EXISTS crawl_targets_due_idx;
ALTER TABLE crawl_targets DROP COLUMN IF EXISTS schedule_minutes;
ALTER TABLE crawl_targets DROP COLUMN IF EXISTS next_run_at;
ALTER TABLE crawl_targets DROP COLUMN IF EXISTS last_run_at;
