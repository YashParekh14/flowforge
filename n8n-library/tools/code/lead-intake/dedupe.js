// Idempotency guard: form tools and webhooks retry, so the same lead can arrive twice.
// Workflow static data persists across *production* executions (not manual test runs).
// For multi-instance/queue-mode deployments, swap this for a Postgres/Redis
// `INSERT ... ON CONFLICT DO NOTHING` on idempotency_key.
const WINDOW_MS = 24 * 60 * 60 * 1000;
const store = $getWorkflowStaticData('global');
store.seen ??= {};

const now = Date.now();
for (const [k, ts] of Object.entries(store.seen)) {
  if (now - ts > WINDOW_MS) delete store.seen[k];
}

const lead = $input.first().json;
const duplicate = Boolean(store.seen[lead.idempotencyKey]);
if (!duplicate) store.seen[lead.idempotencyKey] = now;

return [{ json: { ...lead, duplicate } }];
