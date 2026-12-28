// Every branch ends here.
const has = (n) => $(n).isExecuted;
const d = has('Decide') ? $('Decide').first().json : $('Validate').first().json;
const route = d.route ?? 'ignore';
const created = has('QBO: create bill') ? $('QBO: create bill').first().json.Bill : null;

let outcome = { post: 'posted', hold: 'held', duplicate: 'duplicate', ignore: 'ignored' }[route];
if (route === 'review') {
  const approved = has('Slack: approve?') ? $('Slack: approve?').first().json.data?.approved : undefined;
  outcome = approved === true ? 'posted_after_approval' : approved === false ? 'rejected' : 'expired';
}
const mismatch = created && Math.round(created.TotalAmt * 100) !== Math.round(d.invoice.gross_total * 100);

return [{
  json: {
    run_id: String($execution.id),
    file_hash: $('Hash PDF').first().json.fileHash,
    workflow: 'invoice-to-quickbooks',
    status: 'success',
    route,
    outcome,
    email: d.from,
    confidence: d.invoice?.confidence ?? null,
    input_tokens: d.usage?.input_tokens ?? null,
    output_tokens: d.usage?.output_tokens ?? null,
    duration_ms: Date.now() - new Date(d.receivedAt).getTime(),
    details: JSON.stringify({ reasons: d.reasons ?? [], billId: created?.Id ?? null, totalMismatch: !!mismatch }),
    mismatch: !!mismatch,
    mismatchText: mismatch
      ? 'QuickBooks total ' + created.TotalAmt + ' differs from invoice total ' + d.invoice.gross_total + ' (bill ' + created.Id + ')'
      : '',
  },
}];
