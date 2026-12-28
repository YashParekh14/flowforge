-- Shared audit table for every flow in the library.
-- One row per execution; the error workflow upserts failures onto the same key.
CREATE TABLE IF NOT EXISTS run_log (
  id                bigserial PRIMARY KEY,
  run_id            text        NOT NULL,
  workflow          text        NOT NULL,
  status            text        NOT NULL CHECK (status IN ('success', 'failed')),
  route             text,
  outcome           text,
  email             text,
  score             integer,
  confidence        numeric(4, 3),
  scoring_method    text,
  ai_status         text,
  enrichment_status text,
  input_tokens      integer,
  output_tokens     integer,
  duration_ms       integer,
  failed_node       text,
  error_message     text,
  details           jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, workflow)
);

CREATE INDEX IF NOT EXISTS run_log_workflow_created_idx ON run_log (workflow, created_at DESC);
CREATE INDEX IF NOT EXISTS run_log_failed_idx ON run_log (created_at DESC) WHERE status = 'failed';

-- Handy views for the demo / client dashboard.
CREATE OR REPLACE VIEW run_log_daily AS
SELECT workflow,
       date_trunc('day', created_at) AS day,
       count(*)                                        AS runs,
       count(*) FILTER (WHERE status = 'failed')       AS failures,
       round(avg(duration_ms))                         AS avg_ms,
       sum(coalesce(input_tokens, 0) + coalesce(output_tokens, 0)) AS tokens
FROM run_log
GROUP BY 1, 2;
