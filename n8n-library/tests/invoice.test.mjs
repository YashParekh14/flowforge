import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const AsyncFn = (async () => {}).constructor;
const run = async (file, input, nodes) => {
  const src = readFileSync(new URL('../tools/code/invoice/' + file, import.meta.url), 'utf8');
  const $ = (n) => ({ isExecuted: n in nodes, first: () => ({ json: nodes[n] }) });
  const out = await new AsyncFn('$input', '$', '$execution', src)({ first: () => ({ json: input }) }, $, { id: 1 });
  return out[0].json;
};
const cfg = { homeCurrency: 'GBP', autoPostLimit: 500, minConfidence: 0.85, taxCodes: { 20: 'T20', 0: 'T0' }, defaultExpenseAccountId: '7', vendorAccounts: {} };
const good = { document_type: 'invoice', supplier_name: 'Acme Supplies Ltd', invoice_number: 'INV-100', invoice_date: '2026-12-01',
  due_date: '2026-12-31', currency: 'GBP', lines: [{ description: 'Paper', net_amount: 100, vat_rate: 20 }],
  net_total: 100, vat_total: 20, gross_total: 120, confidence: 0.97, warnings: [] };

async function pipeline(patch = {}, { vendors = [{ Id: '42', DisplayName: 'ACME Supplies Limited' }], bills = [], stop = 'end_turn' } = {}) {
  const v = await run('validate.js', { stop_reason: stop, content: [{ type: 'text', text: JSON.stringify({ ...good, ...patch }) }] },
    { 'Build AI request': { fileName: 'a.pdf', request: {} }, Config: { cfg } });
  return run('decide.js', {}, { Validate: v, Config: { cfg },
    'QBO: vendors': { QueryResponse: { Vendor: vendors } }, 'QBO: existing bills': { QueryResponse: { Bill: bills } } });
}

test('clean small invoice posts', async () => {
  const r = await pipeline();
  assert.equal(r.route, 'post');
  assert.equal(r.bill.VendorRef.value, '42');
  assert.equal(r.bill.Line[0].AccountBasedExpenseLineDetail.TaxCodeRef.value, 'T20');
  assert.ok(r.requestId.length <= 50);
});
test('large or uncertain invoice needs approval', async () => {
  const big = await pipeline({ lines: [{ description: 'x', net_amount: 1000, vat_rate: 20 }], net_total: 1000, vat_total: 200, gross_total: 1200 });
  assert.equal(big.route, 'review');
  assert.equal((await pipeline({ confidence: 0.5 })).route, 'review');
});
test('bad arithmetic, currency, date or VAT rate is held', async () => {
  for (const patch of [{ gross_total: 130 }, { net_total: 90 }, { currency: 'USD' }, { invoice_date: '2026-02-30' },
    { lines: [{ description: 'x', net_amount: 100, vat_rate: 7 }] }]) {
    assert.equal((await pipeline(patch)).route, 'hold', JSON.stringify(patch));
  }
});
test('look-alike vendor is held, never matched', async () => {
  assert.equal((await pipeline({ supplier_name: 'Acme Supplies Group' })).route, 'hold');
});
test('supplier set up in another currency is held with a clear reason', async () => {
  const r = await pipeline({}, { vendors: [{ Id: '42', DisplayName: 'ACME Supplies Limited', CurrencyRef: { value: 'HKD' } }] });
  assert.equal(r.route, 'hold');
  assert.match(r.reasons[0], /HKD/);
});
test('bill carries the invoice currency', async () => {
  const r = await pipeline({}, { vendors: [{ Id: '42', DisplayName: 'ACME Supplies Limited', CurrencyRef: { value: 'GBP' } }] });
  assert.equal(r.bill.CurrencyRef.value, 'GBP');
});
test('same vendor and number is a duplicate', async () => {
  assert.equal((await pipeline({}, { bills: [{ Id: '9', VendorRef: { value: '42' } }] })).route, 'duplicate');
});
test('truncated AI reply is held; statements are ignored', async () => {
  assert.equal((await pipeline({}, { stop: 'max_tokens' })).route, 'hold');
  assert.equal((await pipeline({ document_type: 'statement' })).route, 'ignore');
});
