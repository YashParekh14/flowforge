# FlowForge

AI workflow automation in two parts:

- **FlowForge engine:** a workflow engine built from scratch (TypeScript, Postgres, React), like a small n8n or Zapier with AI built in. Describe a workflow in plain English and it builds it, then runs it durably with retries, human approvals and a run history.
- **n8n library:** seven client-style automations for n8n (leads, invoices, support, content, reporting, onboarding, error handling), built as code with tested logic.

Everything here has run end to end against real accounts (QuickBooks and Stripe in sandbox mode).

## FlowForge engine

**What it does**

- **Plain English to workflow:** Claude turns a description into a workflow definition, which is validated against a schema (no unknown nodes, no loops) before it's saved.
- **Visual editor:** canvas with a form per step, plus "insert data" chips to pass values from earlier steps.
- **Triggers:** webhook (with duplicate protection via an idempotency key) or cron schedule.
- **Run history:** every step's input, output, error and timing, with replay from the failed step.
- **Dashboard:** runs, failures, AI tokens and cost.

**Nodes:** AI classify, extract, summarise, draft, and an agent · Slack, Gmail, Google Sheets, HubSpot, Stripe, Postgres, HTTP · condition, sandboxed JavaScript, wait, human approval.

**How it's built**

- **Durable execution:** each step's result is stored in Postgres. After a crash, a run resumes where it stopped without redoing finished steps. Waits and approvals are stored, not held in memory.
- **Workers:** runs are leased with `FOR UPDATE SKIP LOCKED`, so two workers never take the same run.
- **Retries** with exponential backoff.
- **Credential vault:** secrets encrypted with AES-256-GCM. Each credential is only sent to the hosts it's allowed for. OAuth tokens refresh automatically.
- **Sandboxed code:** user JavaScript runs in QuickJS, isolated from the server.
- **AI guardrails:** outside text is passed as data, never as instructions, and AI output is schema-validated before anything acts on it.

**Tested live:** Slack, Gmail, Google Sheets (with automatic OAuth refresh), HubSpot and Stripe nodes, and a lead workflow with AI scoring, branching and Slack approval. Plus 6 end-to-end tests against Postgres and a clean typecheck.

### Run it

Needs Node 22+, Docker and openssl.

```bash
./setup.sh                 # creates .env, starts Postgres, installs, builds the UI
nano .env                  # add ANTHROPIC_API_KEY
cd engine && npm start     # http://localhost:3000, sign in with ADMIN_TOKEN from .env
```

Add credentials while the server runs (secrets are read without being shown):

```bash
./credential.sh slack slack.com
./credential.sh hubspot api.hubapi.com
./credential.sh stripe api.stripe.com
./credential-google.sh     # Gmail and Sheets: client ID, secret and refresh token
```

Smoke-test an app node: `./test-app.sh stripe`, `./test-app.sh hubspot`, `./test-app.sh gmail you@example.com`, `./test-app.sh sheets <spreadsheet-id>`.

Run the tests:

```bash
cd engine
TEST_DATABASE_URL=postgres://postgres:dev@localhost:5432/flowforge_test npm test
npm run typecheck
```

## n8n library

See [`n8n-library/README.md`](n8n-library/README.md).

| Flow | What it does |
|---|---|
| 00 | Shared error handler: Slack alert and a log row for any failed run |
| 01 | Lead intake: validate, dedupe, AI score, HubSpot, hot alert or human review |
| 02 | Invoice PDFs from Gmail to QuickBooks bills, with maths, VAT and currency checks |
| 03 | Support inbox: AI-drafted reply, Slack approval, Gmail reply |
| 04 | Blog post to LinkedIn, X and newsletter drafts |
| 05 | Daily Stripe payments report to Slack |
| 06 | Client onboarding: Drive folder, welcome email draft, Slack note |

## Known limits

- One admin login; no user accounts or workspaces yet.
- No "Sign in with Google" screens: Google credentials are added with a refresh token.
- Side effects are at-least-once: a crash between sending and saving a step can repeat it (Stripe calls carry an idempotency key).
- Webhooks need a public URL or a tunnel to be reached from the internet.
- The HTTP node can reach local network addresses, so don't expose the engine to untrusted users.
