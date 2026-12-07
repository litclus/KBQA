CREATE TABLE IF NOT EXISTS metric_samples (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  metrics jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS metric_samples_created_idx
  ON metric_samples(created_at DESC);
