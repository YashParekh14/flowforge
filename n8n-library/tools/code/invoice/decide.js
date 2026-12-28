// Route: post | review (a human can approve) | hold (a human must fix) | duplicate | ignore
const data = $('Validate').first().json;
const cfg = $('Config').first().json.cfg;
const inv = data.invoice;
const out = (route, reasons, extra = {}) => [{ json: { ...data, route, reasons, ...extra } }];

if (!data.isInvoice) return out('ignore', ['document is a ' + inv.document_type]);
if (data.problems.length) return out('hold', data.problems);

// Exact match after normalising. No fuzzy matching and no auto-created vendors:
// a look-alike supplier name is how invoice fraud gets paid.
const norm = (s) => String(s).toLowerCase().replace(/&/g, 'and')
  .replace(/\b(limited|ltd|plc|llp|inc|llc)\b/g, '').replace(/[^a-z0-9]/g, '');
const vendors = $('QBO: vendors').first().json.QueryResponse?.Vendor ?? [];
const matches = vendors.filter((v) => norm(v.DisplayName) === norm(inv.supplier_name));
if (matches.length !== 1) {
  const why = matches.length ? 'several vendors match' : 'unknown vendor';
  return out('hold', [why + ' "' + inv.supplier_name + '"']);
}
const vendorId = matches[0].Id;
// QuickBooks rejects a bill whose currency differs from the supplier's, so stop here with a clear reason.
const vendorCurrency = matches[0].CurrencyRef?.value ?? cfg.homeCurrency;
if (vendorCurrency !== inv.currency) {
  return out('hold', ['supplier "' + matches[0].DisplayName + '" is set up in ' + vendorCurrency + ' in QuickBooks, but the invoice is in ' + inv.currency], { vendorId });
}

const bills = $('QBO: existing bills').first().json.QueryResponse?.Bill ?? [];
const dup = bills.find((b) => b.VendorRef?.value === vendorId);
if (dup) return out('duplicate', ['already in QuickBooks as bill ' + dup.Id], { vendorId });

const bill = {
  VendorRef: { value: vendorId },
  DocNumber: inv.invoice_number,
  TxnDate: inv.invoice_date,
  ...(inv.due_date ? { DueDate: inv.due_date } : {}),
  CurrencyRef: { value: inv.currency },
  GlobalTaxCalculation: 'TaxExcluded',
  PrivateNote: 'Imported from email: ' + data.fileName,
  Line: inv.lines.map((l) => ({
    DetailType: 'AccountBasedExpenseLineDetail',
    Amount: l.net_amount,
    Description: l.description,
    AccountBasedExpenseLineDetail: {
      AccountRef: { value: cfg.vendorAccounts[vendorId] ?? cfg.defaultExpenseAccountId },
      TaxCodeRef: { value: cfg.taxCodes[String(l.vat_rate)] },
    },
  })),
};
// Same vendor + number always yields the same id, so QuickBooks ignores a repeated create.
const requestId = Buffer.from(vendorId + '|' + inv.invoice_number).toString('base64url').slice(0, 50);

const reasons = [];
if (inv.gross_total > cfg.autoPostLimit) reasons.push('over auto-post limit of ' + cfg.autoPostLimit);
if (!(inv.confidence >= cfg.minConfidence)) reasons.push('low extraction confidence');
if (inv.warnings.length) reasons.push(...inv.warnings);

return out(reasons.length ? 'review' : 'post', reasons, { vendorId, bill, requestId });
