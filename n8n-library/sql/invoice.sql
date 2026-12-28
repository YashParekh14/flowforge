-- Safe to run alongside the existing run_log.sql.
CREATE TABLE IF NOT EXISTS run_log (
  run_id text NOT NULL, workflow text NOT NULL, status text NOT NULL,
  route text, outcome text, email text, score int, confidence real,
  scoring_method text, ai_status text, enrichment_status text,
  input_tokens int, output_tokens int, duration_ms bigint, details jsonb,
  failed_node text, error_message text, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, workflow)
);
CREATE TABLE IF NOT EXISTS invoice_ingest (
  file_hash  text PRIMARY KEY,
  status     text NOT NULL DEFAULT 'processing',
  message_id text,
  file_name  text,
  claimed_at timestamptz NOT NULL DEFAULT now()
);
