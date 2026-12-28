// Generates flows/02a and 02b. Run: node tools/build-invoice.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const here = new URL('.', import.meta.url);
const js = (f) => ({ jsCode: readFileSync(new URL('code/invoice/' + f, here), 'utf8') });
const cred = (type, name) => ({ [type]: { id: 'REPLACE_' + type, name } });
const PG = cred('postgres', 'Ops Postgres');
const SLACK = cred('slackApi', 'Slack bot');
const CHANNEL = { __rl: true, value: 'REPLACE_WITH_CHANNEL_ID', mode: 'id' };
const RETRY = { retryOnFail: true, maxTries: 3, waitBetweenTries: 3000 };

function flow(name, id) {
  const nodes = [], connections = {};
  const add = (name, type, typeVersion, position, parameters, extra = {}) => {
    nodes.push({ id: id + '-' + nodes.length, name, type: 'n8n-nodes-base.' + type, typeVersion, position, parameters, ...extra });
    return name;
  };
  const link = (from, to, out = 0) => {
    const main = ((connections[from] ??= { main: [] }).main);
    while (main.length <= out) main.push([]);
    main[out].push({ node: to, type: 'main', index: 0 });
  };
  const chain = (...n) => n.slice(1).forEach((to, i) => link(n[i], to));
  const save = (file) => writeFileSync(new URL('../flows/' + file, here), JSON.stringify(
    { id, name, nodes, connections, active: false, settings: { executionOrder: 'v1' } }, null, 2));
  return { add, link, chain, save };
}

// ---- 02a ingest
{
  const f = flow('02a · Invoice intake: Gmail', 'flow02aInvoiceIn');
  const t = f.add('New invoice email', 'gmailTrigger', 1.2, [0, 0], {
    pollTimes: { item: [{ mode: 'everyMinute' }] }, simple: false,
    filters: { q: 'label:invoices has:attachment filename:pdf' },
    options: { downloadAttachments: true, dataPropertyAttachmentsPrefixName: 'attachment_' },
  }, { credentials: cred('gmailOAuth2', 'Gmail') });
  const split = f.add('One item per PDF', 'code', 2, [240, 0], js('split.js'));
  const run = f.add('Process each invoice', 'executeWorkflow', 1.2, [480, 0], {
    workflowId: { __rl: true, value: 'flow02bInvoiceRun', mode: 'id' },
    mode: 'each', options: { waitForSubWorkflow: false },
  });
  f.chain(t, split, run);
  f.save('02a-invoice-intake.json');
}

// ---- 02b process one invoice
{
  const f = flow('02b · Invoice to QuickBooks bill', 'flow02bInvoiceRun');
  const pg = (name, pos, query, values) => f.add(name, 'postgres', 2.5, pos,
    { operation: 'executeQuery', query, options: { queryReplacement: values } }, { credentials: PG, ...RETRY });
  const code = (name, pos, file) => f.add(name, 'code', 2, pos, js(file));
  const iff = (name, pos, expr) => f.add(name, 'if', 2, pos, { conditions: {
    options: { caseSensitive: true, typeValidation: 'loose' }, combinator: 'and',
    conditions: [{ leftValue: expr, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
  }, options: {} });
  const qbo = (name, pos, params) => f.add(name, 'httpRequest', 4.2, pos, {
    authentication: 'predefinedCredentialType', nodeCredentialType: 'quickBooksOAuth2Api', ...params,
  }, { credentials: cred('quickBooksOAuth2Api', 'QuickBooks'), ...RETRY });
  const query = (name, pos, q) => qbo(name, pos, {
    url: "={{ $('Config').first().json.cfg.qboBase }}/query",
    sendQuery: true, queryParameters: { parameters: [{ name: 'query', value: q }, { name: 'minorversion', value: '75' }] },
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Accept', value: 'application/json' }] },
    options: {},
  });
  const slack = (name, pos, text) => f.add(name, 'slack', 2.3, pos,
    { select: 'channel', channelId: CHANNEL, text, otherOptions: {} },
    { credentials: SLACK, ...RETRY, onError: 'continueRegularOutput' });

  const t = f.add('Invoice in', 'executeWorkflowTrigger', 1.1, [0, 0], { inputSource: 'passthrough' });
  const cfg = f.add('Config', 'code', 2, [200, 0], { jsCode: `// EDIT THESE for each client.
const cfg = {
  model: 'claude-sonnet-5-6',
  qboBase: 'https://sandbox-quickbooks.api.intuit.com/v3/company/REPLACE_REALM_ID',
  homeCurrency: 'GBP',
  autoPostLimit: 500,
  minConfidence: 0.85,
  taxCodes: { '20': 'REPLACE_20', '5': 'REPLACE_5', '0': 'REPLACE_0' },
  defaultExpenseAccountId: 'REPLACE_ACCOUNT_ID',
  vendorAccounts: {}, // vendorId -> expense account id
};
const item = $input.first();
return [{ json: { ...item.json, cfg }, binary: item.binary }];` });
  const hash = f.add('Hash PDF', 'crypto', 1, [400, 0], { action: 'hash', type: 'SHA256', binaryData: true, binaryPropertyName: 'invoice', dataPropertyName: 'fileHash', encoding: 'hex' });
  // Claims the file. A crashed claim can be retaken after an hour; anything finished cannot.
  const claim = pg('Claim file', [600, 0],
    "INSERT INTO invoice_ingest (file_hash, message_id, file_name) VALUES ($1,$2,$3) " +
    "ON CONFLICT (file_hash) DO UPDATE SET claimed_at = now() WHERE invoice_ingest.status = 'processing' " +
    "AND invoice_ingest.claimed_at < now() - interval '1 hour' RETURNING file_hash;",
    '={{ [$json.fileHash, $json.messageId, $json.fileName] }}');
  const isNew = iff('New file?', [800, 0], '={{ !!$json.file_hash }}');
  const restore = f.add('Restore PDF', 'code', 2, [1000, 0], { jsCode: "// The Postgres step drops the file, so take it back from the start of the run.\nconst src = $('Invoice in').first();\nconst hashed = $('Hash PDF').first();\nconst binary = src.binary?.invoice ? src.binary : hashed.binary;\nif (!binary?.invoice) throw new Error('PDF not available in this run. Re-send the email instead of retrying.');\nreturn [{ json: hashed.json, binary }];" });
  const prep = code('Build AI request', [1200, 0], 'prep-ai.js');
  const ai = f.add('Claude: extract', 'httpRequest', 4.2, [1400, 0], {
    method: 'POST', url: 'https://api.anthropic.com/v1/messages',
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendHeaders: true, headerParameters: { parameters: [{ name: 'anthropic-version', value: '2026-10-21' }] },
    sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json.request) }}',
    options: { timeout: 120000 },
  }, { credentials: cred('httpHeaderAuth', 'Anthropic API key'), ...RETRY });
  const val = code('Validate', [1600, 0], 'validate.js');
  const vendors = query('QBO: vendors', [1800, 0], 'select Id, DisplayName, CurrencyRef from Vendor where Active = true maxresults 1000');
  const bills = query('QBO: existing bills', [2000, 0],
    "=select Id, VendorRef from Bill where DocNumber = '{{ ($('Validate').first().json.invoice?.invoice_number ?? '').replace(/\\\\/g, '\\\\\\\\').replace(/'/g, \"\\\\'\") }}'");
  const decide = code('Decide', [2200, 0], 'decide.js');

  const isPost = iff('Auto-post?', [2400, 0], "={{ $json.route === 'post' }}");
  const isReview = iff('Needs approval?', [2600, 160], "={{ $json.route === 'review' }}");
  const isHold = iff('On hold?', [2800, 320], "={{ $json.route === 'hold' }}");

  const mark = pg('Mark waiting', [2800, 80], "UPDATE invoice_ingest SET status = 'awaiting_approval' WHERE file_hash = $1;",
    "={{ [$('Hash PDF').first().json.fileHash] }}");
  const approve = f.add('Slack: approve?', 'slack', 2.3, [3000, 80], {
    operation: 'sendAndWait', select: 'channel', channelId: CHANNEL,
    message: "={{ (() => { const d = $('Decide').first().json; return 'Approve bill? ' + d.invoice.supplier_name + ' #' + d.invoice.invoice_number + ', ' + d.invoice.currency + ' ' + d.invoice.gross_total.toFixed(2) + ' (' + d.reasons.join('; ') + '). File: ' + d.fileName; })() }}",
    responseType: 'approval', approvalOptions: { values: { approvalType: 'double' } },
    options: { limitWaitTime: { values: { resumeAmount: 3, resumeUnit: 'days' } } },
  }, { credentials: SLACK, webhookId: 'b2c3d4e5-inv0-4000-8000-approve000002' });
  const approved = iff('Approved?', [3200, 80], '={{ $json.data?.approved === true }}');

  const create = qbo('QBO: create bill', [3400, -80], {
    method: 'POST', url: "={{ $('Config').first().json.cfg.qboBase }}/bill",
    sendQuery: true, queryParameters: { parameters: [
      { name: 'requestid', value: "={{ $('Decide').first().json.requestId }}" }, { name: 'minorversion', value: '75' }] },
    sendHeaders: true, headerParameters: { parameters: [{ name: 'Accept', value: 'application/json' }] },
    sendBody: true, specifyBody: 'json', jsonBody: "={{ JSON.stringify($('Decide').first().json.bill) }}", options: {},
  });
  const hold = slack('Slack: needs a human', [3000, 320],
    "={{ 'Invoice not posted: ' + $json.fileName + ' from ' + $json.from + '. ' + $json.reasons.join('; ') }}");

  const log = code('Build log', [3600, 160], 'build-log.js');
  const save = pg('Save result', [3800, 160],
    'WITH i AS (UPDATE invoice_ingest SET status = $2 WHERE file_hash = $1) ' +
    'INSERT INTO run_log (run_id, workflow, status, route, outcome, email, confidence, input_tokens, output_tokens, duration_ms, details) ' +
    'VALUES ($3,$4,$5,$6,$2,$7,$8,$9,$10,$11,$12::jsonb) ON CONFLICT (run_id, workflow) DO NOTHING;',
    '={{ [$json.file_hash, $json.outcome, $json.run_id, $json.workflow, $json.status, $json.route, $json.email, $json.confidence, $json.input_tokens, $json.output_tokens, $json.duration_ms, $json.details] }}');
  const isMismatch = iff('Total mismatch?', [4000, 160], "={{ $('Build log').first().json.mismatch }}");
  const warn = slack('Slack: check total', [4200, 160], "={{ $('Build log').first().json.mismatchText }}");

  f.chain(t, cfg, hash, claim, isNew, restore, prep, ai, val, vendors, bills, decide, isPost);
  f.link(isPost, create, 0); f.link(isPost, isReview, 1);
  f.link(isReview, mark, 0); f.link(isReview, isHold, 1);
  f.chain(mark, approve, approved);
  f.link(approved, create, 0); f.link(approved, log, 1);
  f.link(isHold, hold, 0); f.link(isHold, log, 1);
  f.link(hold, log); f.chain(create, log, save, isMismatch, warn);
  f.save('02b-invoice-to-quickbooks.json');
}
