// Normalize & validate the inbound lead. Webhook payload lives under `body`.
// Single-item flow: one webhook call = one lead.
const body = $input.first().json.body ?? {};
const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

const email = str(body.email).toLowerCase();
const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
const domain = emailOk ? email.split('@')[1] : null;
const FREE = ['gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com',
  'live.com', 'icloud.com', 'proton.me', 'protonmail.com', 'aol.com'];

const firstName = str(body.firstName ?? body.first_name);
const lastName = str(body.lastName ?? body.last_name);
const company = str(body.company);

const errors = [];
if (!emailOk) errors.push('email: missing or invalid');
if (!firstName && !company) errors.push('firstName or company: at least one required');
const message = str(body.message).slice(0, 4000); // cap untrusted free text

return [{
  json: {
    runId: $execution.id,
    receivedAt: new Date().toISOString(),
    source: str(body.source) || 'webform',
    formId: str(body.formId) || 'default',
    email,
    domain,
    isFreeEmail: domain ? FREE.includes(domain) : null,
    firstName,
    lastName,
    company,
    phone: str(body.phone),
    budget: str(body.budget),
    message,
    // Same person + same form within the dedupe window = same lead.
    idempotencyKey: `${email}|${str(body.formId) || 'default'}`,
    valid: errors.length === 0,
    errors,
  },
}];
