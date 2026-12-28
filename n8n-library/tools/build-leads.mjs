// Generates importable n8n workflow JSON into ../flows. Run: node tools/build.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Flow, note } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'flows');
mkdirSync(out, { recursive: true });
const code = (flow, file) => readFileSync(join(here, 'code', flow, file), 'utf8');

// Credential placeholders: n8n matches by name on import and flags any that are missing.
const CRED = {
  webhookAuth: { httpHeaderAuth: { id: 'REPLACE_webhook', name: 'Lead webhook secret' } },
  apollo: { httpHeaderAuth: { id: 'REPLACE_apollo', name: 'Apollo API key' } },
  anthropic: { httpHeaderAuth: { id: 'REPLACE_anthropic', name: 'Anthropic API key' } },
  hubspot: { hubspotAppToken: { id: 'REPLACE_hubspot', name: 'HubSpot private app' } },
  slack: { slackApi: { id: 'REPLACE_slack', name: 'Slack bot' } },
  postgres: { postgres: { id: 'REPLACE_postgres', name: 'Ops Postgres' } },
};
const SLACK_CHANNEL = { __rl: true, value: 'REPLACE_WITH_CHANNEL_ID', mode: 'id' };
const RETRY = { retryOnFail: true, maxTries: 3, waitBetweenTries: 2000 };

const LOG_SQL =
  'INSERT INTO run_log (run_id, workflow, status, route, outcome, email, score, confidence, ' +
  'scoring_method, ai_status, enrichment_status, input_tokens, output_tokens, duration_ms, details) ' +
  'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb) ' +
  'ON CONFLICT (run_id, workflow) DO NOTHING;';

// ---------------------------------------------------------------- 00 Error handler
{
  const f = new Flow('00 · Error handler (shared)');
  note(f, 'About', '## Shared error workflow\nSet this as **Settings → Error workflow** on every flow in the library. ' +
    'Every failed execution is logged to `run_log` and posted to Slack with a link to the execution.',
  [-40, -220], 420, 180, 3);
  const t = f.add('On workflow error', 'n8n-nodes-base.errorTrigger', 1, [0, 0]);
  const fmt = f.add('Format error', 'n8n-nodes-base.code', 2, [240, 0], { jsCode: code('lead-intake', 'error-format.js') });
  const slack = f.add('Alert Slack', 'n8n-nodes-base.slack', 2.3, [480, -100], {
    select: 'channel', channelId: SLACK_CHANNEL, text: '={{ $json.slackText }}', otherOptions: { mrkdwn: true },
  }, { credentials: CRED.slack, ...RETRY, onError: 'continueRegularOutput' });
  const pg = f.add('Log failure', 'n8n-nodes-base.postgres', 2.5, [480, 100], {
    operation: 'executeQuery',
    query: 'INSERT INTO run_log (run_id, workflow, status, failed_node, error_message, details) ' +
      'VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT (run_id, workflow) DO UPDATE SET ' +
      'status = EXCLUDED.status, failed_node = EXCLUDED.failed_node, error_message = EXCLUDED.error_message;',
    options: { queryReplacement: '={{ [$json.run_id, $json.workflow, $json.status, $json.failed_node, $json.error_message, JSON.stringify({ url: $json.execution_url })] }}' },
  }, { credentials: CRED.postgres, ...RETRY });
  f.chain(t, fmt, slack);
  f.link(fmt, pg);
  writeFileSync(join(out, '00-error-handler.json'), JSON.stringify(f.validate().toJSON(), null, 2));
}

// ---------------------------------------------------------------- 01 Lead intake
{
  const f = new Flow('01 · Lead intake: enrich, AI score, CRM, Slack', { callerPolicy: 'workflowsFromSameOwner' });
  const C = (file) => ({ jsCode: code('lead-intake', file) });
  const y = 0;

  note(f, 'Overview',
    '## Lead intake\n**Webhook → validate → dedupe → enrich → AI score → HubSpot → route**\n\n' +
    '- **Hot** (score ≥ 75, confidence ≥ 0.6): Slack alert\n' +
    '- **Review** (low confidence or AI failure): Slack approve/reject, human in the loop\n' +
    '- **Nurture**: CRM only\n\n' +
    'Every run is written to `run_log`. Failures go to the shared error workflow. ' +
    'Enrichment and AI calls retry 3× and degrade gracefully instead of dropping the lead.',
    [-40, -360], 520, 300, 7);

  const hook = f.add('Lead webhook', 'n8n-nodes-base.webhook', 2, [0, y], {
    httpMethod: 'POST', path: 'lead-intake', authentication: 'headerAuth', responseMode: 'responseNode', options: {},
  }, { credentials: CRED.webhookAuth, webhookId: 'a6b1c2d3-lead-4000-8000-intake000001' });

  const norm = f.add('Normalize & validate', 'n8n-nodes-base.code', 2, [240, y], C('normalize.js'));

  const ifValid = f.add('Valid?', 'n8n-nodes-base.if', 2.2, [480, y], {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{ id: 'valid', leftValue: '={{ $json.valid }}', rightValue: true,
        operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  });

  const r422 = f.add('Respond 422', 'n8n-nodes-base.respondToWebhook', 1.4, [720, 200], {
    respondWith: 'json', responseBody: '={{ { status: "rejected", errors: $json.errors } }}',
    options: { responseCode: 422 },
  });

  const dedupe = f.add('Dedupe', 'n8n-nodes-base.code', 2, [720, y], C('dedupe.js'));

  const ifDup = f.add('Duplicate?', 'n8n-nodes-base.if', 2.2, [960, y], {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{ id: 'dup', leftValue: '={{ $json.duplicate }}', rightValue: true,
        operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  });

  const r200 = f.add('Respond 200 duplicate', 'n8n-nodes-base.respondToWebhook', 1.4, [1200, -200], {
    respondWith: 'json', responseBody: '={{ { status: "duplicate", runId: $json.runId } }}',
    options: { responseCode: 200 },
  });

  // Acknowledge fast, then keep processing: form tools time out if we make them wait on AI calls.
  const r202 = f.add('Respond 202 accepted', 'n8n-nodes-base.respondToWebhook', 1.4, [1200, y], {
    respondWith: 'json', responseBody: '={{ { status: "accepted", runId: $json.runId } }}',
    options: { responseCode: 202 },
  });

  const enrich = f.add('Enrich (Apollo)', 'n8n-nodes-base.httpRequest', 4.2, [1440, y], {
    method: 'POST',
    url: 'https://api.apollo.io/api/v1/people/match',
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify({ email: $json.email, reveal_personal_emails: false }) }}',
    options: { timeout: 15000 },
  }, { credentials: CRED.apollo, ...RETRY, onError: 'continueRegularOutput', alwaysOutputData: true });

  const merge = f.add('Merge enrichment', 'n8n-nodes-base.code', 2, [1680, y], C('merge-enrichment.js'));
  const build = f.add('Build AI request', 'n8n-nodes-base.code', 2, [1920, y], C('build-ai-request.js'));

  const score = f.add('AI score (Claude)', 'n8n-nodes-base.httpRequest', 4.2, [2160, y], {
    method: 'POST',
    url: 'https://api.anthropic.com/v1/messages',
    authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
    sendHeaders: true,
    headerParameters: { parameters: [{ name: 'anthropic-version', value: '2026-10-21' }] },
    sendBody: true, specifyBody: 'json',
    jsonBody: '={{ JSON.stringify($json.anthropicRequest) }}',
    options: { timeout: 45000 },
  }, { credentials: CRED.anthropic, retryOnFail: true, maxTries: 3, waitBetweenTries: 4000,
    onError: 'continueRegularOutput', alwaysOutputData: true });

  const parse = f.add('Parse & route', 'n8n-nodes-base.code', 2, [2400, y], C('parse-ai.js'));

  const hubspot = f.add('Upsert HubSpot contact', 'n8n-nodes-base.hubspot', 2.1, [2640, y], {
    authentication: 'appToken',
    resource: 'contact',
    operation: 'upsert',
    email: '={{ $json.email }}',
    additionalFields: {
      firstName: '={{ $json.firstName }}',
      lastName: '={{ $json.lastName }}',
      companyName: '={{ $json.company || $json.enrichment.companyName || "" }}',
      jobTitle: '={{ $json.enrichment.title || "" }}',
      phoneNumber: '={{ $json.phone }}',
      customPropertiesUi: {
        customPropertiesValues: [
          { property: 'ai_lead_score', value: '={{ $json.scoring.score }}' },
          { property: 'ai_lead_route', value: '={{ $json.route }}' },
        ],
      },
    },
  }, { credentials: CRED.hubspot, ...RETRY });

  const sw = f.add('Route', 'n8n-nodes-base.switch', 3.2, [2880, y], {
    rules: {
      values: ['hot', 'review', 'nurture'].map((r) => ({
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
          conditions: [{ id: r, leftValue: "={{ $('Parse & route').item.json.route }}", rightValue: r,
            operator: { type: 'string', operation: 'equals' } }],
          combinator: 'and',
        },
        renameOutput: true, outputKey: r,
      })),
    },
    options: {},
  });

  const hotMsg =
    "=:fire: *Hot lead* {{ $('Parse & route').item.json.firstName }} {{ $('Parse & route').item.json.lastName }} " +
    "({{ $('Parse & route').item.json.company || $('Parse & route').item.json.domain }}), score " +
    "*{{ $('Parse & route').item.json.scoring.score }}*\n" +
    "• {{ $('Parse & route').item.json.scoring.reasons.join('\\n• ') }}\n" +
    "*Next:* {{ $('Parse & route').item.json.scoring.suggested_next_step }}";

  const hot = f.add('Slack: hot lead', 'n8n-nodes-base.slack', 2.3, [3120, -200], {
    select: 'channel', channelId: SLACK_CHANNEL, text: hotMsg, otherOptions: { mrkdwn: true },
  }, { credentials: CRED.slack, ...RETRY });

  const review = f.add('Slack: human review', 'n8n-nodes-base.slack', 2.3, [3120, y], {
    operation: 'sendAndWait',
    select: 'channel', channelId: SLACK_CHANNEL,
    message:
      "=:eyes: *Lead needs review* ({{ $('Parse & route').item.json.scoring.method === 'ai' ? 'low confidence' : 'AI unavailable' }})\n" +
      "{{ $('Parse & route').item.json.email }}, score {{ $('Parse & route').item.json.scoring.score }}, " +
      "confidence {{ $('Parse & route').item.json.scoring.confidence }}\n" +
      "• {{ $('Parse & route').item.json.scoring.reasons.join('\\n• ') }}\nTreat as hot?",
    approvalOptions: { values: { approvalType: 'double', approveLabel: 'Hot: alert sales', disapproveLabel: 'Not now' } },
    options: { limitWaitTime: { values: { limitType: 'afterTimeInterval', resumeAmount: 24, resumeUnit: 'hours' } } },
  }, { credentials: CRED.slack, webhookId: 'b7c2d3e4-lead-4000-8000-approval0001' });

  const ifApproved = f.add('Approved?', 'n8n-nodes-base.if', 2.2, [3360, y], {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
      conditions: [{ id: 'ok', leftValue: '={{ $json.data?.approved }}', rightValue: true,
        operator: { type: 'boolean', operation: 'true', singleValue: true } }],
      combinator: 'and',
    },
    options: {},
  });

  const approvedHot = f.add('Slack: approved hot lead', 'n8n-nodes-base.slack', 2.3, [3600, -100], {
    select: 'channel', channelId: SLACK_CHANNEL, text: hotMsg.replace(':fire: *Hot lead*', ':white_check_mark: *Approved hot lead*'),
    otherOptions: { mrkdwn: true },
  }, { credentials: CRED.slack, ...RETRY });

  const log = f.add('Build log row', 'n8n-nodes-base.code', 2, [3840, y], C('build-log.js'));
  const pg = f.add('Write run_log', 'n8n-nodes-base.postgres', 2.5, [4080, y], {
    operation: 'executeQuery',
    query: LOG_SQL,
    options: { queryReplacement: '={{ [$json.run_id, $json.workflow, $json.status, $json.route, $json.outcome, $json.email, $json.score, $json.confidence, $json.scoring_method, $json.ai_status, $json.enrichment_status, $json.input_tokens, $json.output_tokens, $json.duration_ms, $json.details] }}' },
  }, { credentials: CRED.postgres, ...RETRY });

  f.chain(hook, norm, ifValid);
  f.link(ifValid, dedupe, 0).link(ifValid, r422, 1);
  f.link(dedupe, ifDup);
  f.link(ifDup, r200, 0).link(ifDup, r202, 1);
  f.chain(r202, enrich, merge, build, score, parse, hubspot, sw);
  f.link(sw, hot, 0).link(sw, review, 1).link(sw, log, 2);
  f.link(review, ifApproved);
  f.link(ifApproved, approvedHot, 0).link(ifApproved, log, 1);
  f.link(hot, log).link(approvedHot, log);
  f.link(log, pg);

  writeFileSync(join(out, '01-lead-intake.json'), JSON.stringify(f.validate().toJSON(), null, 2));
}

console.log('Built flows ->', out);
