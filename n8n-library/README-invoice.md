# 02 · Invoice email → QuickBooks bill

Gmail (label `invoices`) → one run per PDF → dedupe by file hash → Claude extracts →
code re-checks the arithmetic, VAT, dates and currency → vendor match and duplicate check in QuickBooks →
auto-post, Slack approval, or hold → `run_log`.

| Case | Result |
|---|---|
| Clean, known vendor, ≤ £500 | Bill created |
| Over £500, low confidence or AI warnings | Slack approve / reject (3 days) |
| Unknown vendor, maths or VAT wrong, foreign currency, supplier set up in another currency | Held, Slack alert |
| Same vendor + invoice number | Skipped as duplicate |
| Statement, credit note, other | Ignored and logged |

## Setup
1. `psql "$DATABASE_URL" -f sql/invoice.sql`
2. Import `flows/02b-…` first, then `flows/02a-…`.
3. Credentials: Gmail OAuth2, Anthropic API key (header auth, `x-api-key`), QuickBooks OAuth2 (sandbox), Slack bot, Postgres.
4. Edit the **Config** node: realm ID, tax code IDs, expense account ID. Set the Slack channel ID.
5. Set **Settings → Error workflow** to `00 · Error handler` on both, then activate both.

Find the IDs with the QuickBooks query API: `select Id, Name from TaxCode`, `select Id, Name from Account where AccountType = 'Expense'`. Use a sandbox company in the same country as `homeCurrency` (a UK sandbox for GBP and UK VAT), and check suppliers' currency with `select Id, DisplayName, CurrencyRef from Vendor`.

## Test
`node --test tests/invoice.test.mjs`. Rebuild the JSON after editing code: `node tools/build-invoice.mjs`.

## Known limits
- If a run fails, send the email again rather than using n8n's retry: retries may not keep the PDF. Clear a stuck claim with `delete from invoice_ingest where file_hash = '…'`.
- PDFs over 10 MB are skipped silently. Photo/scan attachments (JPG, PNG) are not handled.
- Credit notes are not posted.
- The vendor list is capped at 1,000.
