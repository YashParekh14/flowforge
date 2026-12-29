// What each step type looks like: its group (colour), icon, label and one-line summary.
import React from 'react';

const P = {
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.6 2.4 3.9 5.2 3.9 8.5s-1.3 6.1-3.9 8.5c-2.6-2.4-3.9-5.2-3.9-8.5s1.3-6.1 3.9-8.5z" /></>,
  hash: <path d="M9 4 7.5 20M16.5 4 15 20M4.5 9h16M3.5 15h16" />,
  mail: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></>,
  grid: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M4 10h16M4 15h16M10 4v16" /></>,
  people: <><circle cx="9" cy="9" r="3" /><path d="M3.5 19c.8-3 3-4.5 5.5-4.5s4.7 1.5 5.5 4.5" /><circle cx="17" cy="8" r="2.3" /><path d="M16 13.2c2.2 0 3.9 1.3 4.5 3.8" /></>,
  card: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M3 10h18M7 14.5h4" /></>,
  db: <><ellipse cx="12" cy="6" rx="7" ry="2.5" /><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" /></>,
  code: <path d="m9 7-5 5 5 5M15 7l5 5-5 5" />,
  fork: <><circle cx="6" cy="6" r="2" /><circle cx="18" cy="6" r="2" /><circle cx="12" cy="19" r="2" /><path d="M6 8c0 4 6 4 6 9M18 8c0 4-6 4-6 9" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></>,
  hand: <><path d="M5 12.5 9.5 17 19 7.5" /><circle cx="12" cy="12" r="9" /></>,
  tag: <><path d="M4 12V5a1 1 0 0 1 1-1h7l8 8-8 8-8-8z" /><circle cx="8.5" cy="8.5" r="1.3" /></>,
  scan: <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 10h8M8 14h5" />,
  lines: <path d="M5 6h14M5 10h14M5 14h9M5 18h6" />,
  pen: <path d="m14.5 5.5 4 4L9 19H5v-4zM12.5 7.5l4 4" />,
  agent: <><rect x="5" y="8" width="14" height="11" rx="3" /><path d="M12 4v4M9 13h.01M15 13h.01M9.5 16.5h5" /></>,
  bolt: <path d="M13 3 5 13.5h6L10 21l8-10.5h-6z" />,
  hook: <><path d="M8 7a4 4 0 1 1 6.5 3.1L12 12v3" /><circle cx="12" cy="19" r="1.6" /><path d="M5 19h3.5M15.5 19H19" /></>,
  cal: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></>,
};
export function Icon({ name, size = 18 }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{P[name]}</svg>;
}

const cut = (s, n = 42) => { s = String(s ?? '').replace(/\{\{\s*([\w.]+)\s*\}\}/g, '‹$1›').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const host = (u) => { try { return new URL(String(u)).host; } catch { return cut(u, 30); } };

export const GROUPS = [
  { id: 'ai', name: 'AI' },
  { id: 'apps', name: 'Apps' },
  { id: 'logic', name: 'Logic' },
  { id: 'people', name: 'People' },
];

export const TYPES = {
  'ai.classify': { group: 'ai', icon: 'tag', label: 'Classify', blurb: 'Sort text into labels you choose', sum: (p) => (p.labels ?? []).join(' / ') || 'Choose labels' },
  'ai.extract': { group: 'ai', icon: 'scan', label: 'Extract', blurb: 'Pull named fields out of text', sum: (p) => (p.fields ?? []).join(', ') || 'Choose fields' },
  'ai.summarise': { group: 'ai', icon: 'lines', label: 'Summarise', blurb: 'Condense text for a reader', sum: (p) => cut(p.instructions) || 'Add instructions' },
  'ai.draft': { group: 'ai', icon: 'pen', label: 'Draft', blurb: 'Write a reply or message', sum: (p) => cut(p.instructions) || 'Add instructions' },
  'ai.agent': { group: 'ai', icon: 'agent', label: 'Agent', blurb: 'Answer using lookup tools', sum: (p) => cut(p.task) || 'Describe the task' },
  'slack.message': { group: 'apps', icon: 'hash', label: 'Slack message', blurb: 'Post to a channel', sum: (p) => p.channel || 'Choose a channel' },
  'gmail.send': { group: 'apps', icon: 'mail', label: 'Send email', blurb: 'Send from Gmail', sum: (p) => p.to ? 'To ' + cut(p.to, 34) : 'Add a recipient' },
  'sheets.append': { group: 'apps', icon: 'grid', label: 'Add sheet row', blurb: 'Append to Google Sheets', sum: (p) => p.range || 'Choose a sheet' },
  'hubspot.upsertContact': { group: 'apps', icon: 'people', label: 'HubSpot contact', blurb: 'Create or update a contact', sum: (p) => cut(p.email, 36) || 'Map the email' },
  'stripe.createCustomer': { group: 'apps', icon: 'card', label: 'Stripe customer', blurb: 'Create a customer', sum: (p) => cut(p.email, 36) || 'Map the email' },
  'postgres.query': { group: 'apps', icon: 'db', label: 'Database query', blurb: 'Run SQL on Postgres', sum: (p) => cut(p.sql, 36) || 'Write a query' },
  http: { group: 'apps', icon: 'globe', label: 'HTTP request', blurb: 'Call any web API', sum: (p) => p.url ? `${p.method ?? 'GET'} ${host(p.url)}` : 'Add a URL' },
  condition: { group: 'logic', icon: 'fork', label: 'Condition', blurb: 'Branch on true or false', sum: (p) => p.left ? cut(`${p.left} ${p.op ?? '?'} ${p.right ?? ''}`, 38) : 'Set the rule' },
  code: { group: 'logic', icon: 'code', label: 'Code', blurb: 'Run JavaScript in a sandbox', sum: (p) => p.code ? cut(p.code, 34) : 'Write a function' },
  wait: { group: 'logic', icon: 'clock', label: 'Wait', blurb: 'Pause before the next step', sum: (p) => p.seconds ? humanWait(p.seconds) : 'Set a delay' },
  approval: { group: 'people', icon: 'hand', label: 'Approval', blurb: 'Wait for a person to approve', sum: () => 'Waits for approve or reject' },
};
export const typeInfo = (t) => TYPES[t] ?? { group: 'logic', icon: 'bolt', label: t, blurb: '', sum: () => '' };

function humanWait(s) {
  if (typeof s !== 'number') return cut(s, 30);
  if (s >= 86400) return `${+(s / 86400).toFixed(1)} days`;
  if (s >= 3600) return `${+(s / 3600).toFixed(1)} hours`;
  if (s >= 60) return `${+(s / 60).toFixed(1)} minutes`;
  return `${s} seconds`;
}
export const TRIGGERS = {
  manual: { icon: 'bolt', label: 'Run by hand', sum: () => 'Starts when you press Run' },
  webhook: { icon: 'hook', label: 'Webhook', sum: () => 'Starts when data is posted' },
  cron: { icon: 'cal', label: 'Schedule', sum: (t) => t.cron ? 'Cron ' + t.cron : 'Set a schedule' },
};
