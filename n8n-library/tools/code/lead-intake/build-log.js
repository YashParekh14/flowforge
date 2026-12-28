// One structured log row per run, whichever branch finished. Feeds the run_log table
// (see sql/run_log.sql) so every execution is auditable outside n8n's own history.
const lead = $('Parse & route').first().json;

// Read the approval from the approval node itself: on the approved path our direct input
// is the follow-up Slack post, not the approval. Slack send-and-wait returns { data: { approved } }.
let approved;
if (lead.route === 'review') {
  try { approved = $('Slack: human review').first().json?.data?.approved; } catch { approved = undefined; }
}
const outcome =
  lead.route === 'review' ? (approved === true ? 'approved_hot' : approved === false ? 'rejected' : 'pending')
  : lead.route;

return [{
  json: {
    run_id: String(lead.runId),
    workflow: $workflow.name, // must match what the error workflow logs, for joins/dashboards
    status: 'success',
    route: lead.route,
    outcome,
    email: lead.email,
    score: lead.scoring.score,
    confidence: lead.scoring.confidence,
    scoring_method: lead.scoring.method,
    ai_status: lead.aiStatus,
    enrichment_status: lead.enrichment?.status ?? null,
    input_tokens: lead.aiUsage?.input ?? null,
    output_tokens: lead.aiUsage?.output ?? null,
    duration_ms: Date.now() - new Date(lead.receivedAt).getTime(),
    details: JSON.stringify({ reasons: lead.scoring.reasons, next: lead.scoring.suggested_next_step }),
  },
}];
