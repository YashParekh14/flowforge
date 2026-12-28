// Merge enrichment into the lead. Enrichment is best-effort: the HTTP node is set to
// continue on failure, so a dead enrichment API degrades the score instead of killing the run.
const lead = $('Dedupe').first().json;
const res = $input.first().json;

let enrichment = { status: 'skipped' };
if (res && res.error) {
  enrichment = { status: 'failed', error: String(res.error.message ?? res.error).slice(0, 300) };
} else if (res && res.person) {
  const p = res.person;
  const org = p.organization ?? {};
  enrichment = {
    status: 'ok',
    title: p.title ?? null,
    seniority: p.seniority ?? null,
    linkedinUrl: p.linkedin_url ?? null,
    companyName: org.name ?? null,
    companySize: org.estimated_num_employees ?? null,
    industry: org.industry ?? null,
    country: org.country ?? p.country ?? null,
  };
} else {
  enrichment = { status: 'no_match' };
}

return [{ json: { ...lead, enrichment } }];
