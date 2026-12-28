CREATE TABLE IF NOT EXISTS workflows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, definition jsonb NOT NULL,
  active boolean NOT NULL DEFAULT false, webhook_key text NOT NULL DEFAULT replace(gen_random_uuid()::text,'-',''),
  next_fire_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workflow_id uuid NOT NULL REFERENCES workflows ON DELETE CASCADE,
  definition jsonb NOT NULL, trigger jsonb NOT NULL, status text NOT NULL DEFAULT 'queued',
  dedupe_key text, wake_at timestamptz, lease_owner uuid, lease_until timestamptz, attempts int NOT NULL DEFAULT 0,
  error text, created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
  UNIQUE (workflow_id, dedupe_key));
CREATE TABLE IF NOT EXISTS steps (
  run_id uuid NOT NULL REFERENCES runs ON DELETE CASCADE, node_id text NOT NULL, status text NOT NULL,
  input jsonb, output jsonb, error text, attempts int NOT NULL DEFAULT 0, approval_token text UNIQUE,
  wake_at timestamptz, input_tokens int NOT NULL DEFAULT 0, output_tokens int NOT NULL DEFAULT 0,
  started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, PRIMARY KEY (run_id, node_id));
CREATE TABLE IF NOT EXISTS credentials (
  name text PRIMARY KEY, allowed_hosts text[] NOT NULL DEFAULT '{}', secret bytea NOT NULL);
