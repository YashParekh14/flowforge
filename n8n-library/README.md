# n8n automation library

Client-style automations built as code: each flow's JSON is generated from source in `tools/`, and the Code-node logic lives in plain `.js` files with unit tests.

| Flow | What it does | Accounts |
|---|---|---|
| 00 · Error handler | Any failed run → Slack alert with a link to the execution, plus a row in `run_log` | Slack, Postgres |
| 01 · Lead intake | Webhook → validate → dedupe → enrich → Claude scores the lead → HubSpot → hot alert, human review or nurture | Claude, HubSpot, Slack, Postgres, Apollo (optional) |
| 02 · Invoice to QuickBooks | Invoice PDFs from Gmail → Claude extracts → code checks maths, VAT and currency → bill posted, sent for approval, or held | Gmail, Claude, QuickBooks, Slack, Postgres |
| 03 · Support inbox | Labelled support email → Claude drafts a reply → Slack approval → Gmail reply | Gmail, Claude, Slack |
| 04 · Content repurpose | New blog post (RSS) → LinkedIn, X and newsletter drafts in Slack | Claude, Slack |
| 05 · Daily KPI | 08:30 every day → yesterday's Stripe payments summed per currency → Slack | Stripe, Slack |
| 06 · Client onboarding | "Contract signed" webhook → Drive folder, welcome email draft, Slack note | Google Drive, Gmail, Slack |

All seven ran end to end against real accounts (QuickBooks and Stripe in sandbox mode) in December 2026.

## Setup

1. `psql "$DATABASE_URL" -f sql/run_log.sql -f sql/invoice.sql`
2. Import `00` first, then the others (`02b` before `02a`). Replace `REPLACE_WITH_CHANNEL_ID` in Slack nodes, connect credentials, and set **Settings → Error workflow → 00** on each flow. An error workflow must be published before other flows can use it.
3. If n8n runs in Docker and Postgres in another container, put both on the same Docker network and use the container name as the host.

Flow-specific notes: `README-invoice.md` (02). For 01, create HubSpot contact properties `ai_lead_score` (number) and `ai_lead_route` (text), and use a HubSpot Service Key with contact read and write scopes.

## Development

```bash
node tools/build-leads.mjs && node tools/build-invoice.mjs && node tools/build-more.mjs   # regenerate flows/*.json
node tests/lead-intake.test.cjs && node --test tests/invoice.test.mjs                      # logic tests
```
