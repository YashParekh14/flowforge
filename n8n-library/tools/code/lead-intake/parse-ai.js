// Validate the model's output against the schema, fall back to deterministic rules if the
// call failed or the output is malformed, and decide the route.
const lead = { ...$('Build AI request').first().json };
delete lead.anthropicRequest;
const res = $input.first().json;

const CONFIDENCE_FLOOR = 0.6;
const HOT_THRESHOLD = 75;

let ai = null;
let aiStatus = 'ok';
let aiError = null;

if (res.error) {
  aiStatus = 'call_failed';
  aiError = String(res.error.message ?? res.error).slice(0, 300);
} else {
  const text = (res.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  let x = null;
  try { x = JSON.parse(text); } catch { x = null; }
  const valid =
    x &&
    Number.isInteger(x.score) && x.score >= 0 && x.score <= 100 &&
    ['hot', 'warm', 'cold'].includes(x.tier) &&
    typeof x.confidence === 'number' && x.confidence >= 0 && x.confidence <= 1 &&
    Array.isArray(x.reasons) && x.reasons.every((r) => typeof r === 'string') &&
    typeof x.suggested_next_step === 'string';
  if (valid) {
    ai = { ...x, reasons: x.reasons.slice(0, 3) };
  } else {
    aiStatus = 'invalid_output';
    aiError = 'Model output failed schema check';
  }
}

// Deterministic fallback so a model outage never loses a lead.
function ruleScore(l) {
  let s = 40;
  if (l.isFreeEmail === false) s += 15;
  if (l.enrichment?.status === 'ok') s += 10;
  if (['founder', 'c_suite', 'owner', 'vp', 'head', 'director'].includes(l.enrichment?.seniority)) s += 15;
  if (/\d/.test(l.budget)) s += 10;
  return Math.min(s, 100);
}

const usage = res.usage ?? null;
const scoring = ai
  ? { ...ai, method: 'ai' }
  : { score: ruleScore(lead), tier: null, confidence: 0, reasons: ['AI unavailable: rule-based score'],
      suggested_next_step: 'Review manually', method: 'rules' };

const needsHuman = scoring.method !== 'ai' || scoring.confidence < CONFIDENCE_FLOOR;
const route = needsHuman ? 'review' : scoring.score >= HOT_THRESHOLD ? 'hot' : 'nurture';

return [{
  json: {
    ...lead,
    scoring,
    aiStatus,
    aiError,
    aiUsage: usage ? { input: usage.input_tokens, output: usage.output_tokens } : null,
    route,
  },
}];
