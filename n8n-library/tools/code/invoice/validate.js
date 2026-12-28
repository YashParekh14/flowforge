// Deterministic checks on the model output. Money is compared in integer pence.
const res = $input.first().json;
const meta = { ...$('Build AI request').first().json };
delete meta.request;
const cfg = $('Config').first().json.cfg;

let inv = null;
try {
  if (res.stop_reason !== 'end_turn') throw new Error(res.stop_reason);
  inv = JSON.parse(res.content.find((b) => b.type === 'text').text);
} catch { /* refusal, truncation or bad JSON: handled below */ }

const p = (n) => Math.round(Number(n) * 100);
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) &&
  new Date(s).toISOString().startsWith(s);
const problems = [];

if (!inv) problems.push('AI extraction unreadable');
else {
  if (!inv.supplier_name.trim()) problems.push('no supplier name');
  if (!inv.invoice_number.trim()) problems.push('no invoice number');
  if (inv.invoice_number.length > 21) problems.push('invoice number over 21 characters (QuickBooks limit)');
  if (!isDate(inv.invoice_date)) problems.push('invalid invoice date');
  if (inv.due_date && !isDate(inv.due_date)) problems.push('invalid due date');
  if (inv.currency !== cfg.homeCurrency) problems.push('currency ' + inv.currency + ' is not ' + cfg.homeCurrency);
  if (!(inv.gross_total > 0)) problems.push('total is not positive');
  if (!inv.lines.length) problems.push('no line items');

  const net = inv.lines.reduce((s, l) => s + p(l.net_amount), 0);
  if (net !== p(inv.net_total)) problems.push('lines do not add up to net total');
  if (p(inv.net_total) + p(inv.vat_total) !== p(inv.gross_total)) problems.push('net + VAT does not equal gross');
  const vat = inv.lines.reduce((s, l) => s + p(l.net_amount) * l.vat_rate / 100, 0);
  if (Math.abs(vat - p(inv.vat_total)) > Math.max(2, inv.lines.length)) problems.push('VAT does not match line rates');
  const unmapped = [...new Set(inv.lines.map((l) => String(l.vat_rate)))].filter((r) => !cfg.taxCodes[r]);
  if (unmapped.length) problems.push('no tax code mapped for VAT rate ' + unmapped.join(', '));
}

return [{
  json: {
    ...meta,
    invoice: inv,
    problems,
    isInvoice: inv ? inv.document_type === 'invoice' : true,
    usage: res.usage ?? null,
  },
}];
