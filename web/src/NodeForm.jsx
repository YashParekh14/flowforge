import React, { useRef, useState } from 'react';

// [name, kind]: text | area | json | list | number | op
const FIELDS = {
  http: [['method'], ['url'], ['body', 'json'], ['headers', 'json']],
  'slack.message': [['channel'], ['text', 'area']],
  'gmail.send': [['to'], ['subject'], ['text', 'area']],
  'sheets.append': [['spreadsheetId'], ['range'], ['values', 'json']],
  'hubspot.upsertContact': [['email'], ['properties', 'json']],
  'stripe.createCustomer': [['email'], ['name']],
  'postgres.query': [['sql', 'area'], ['values', 'json']],
  code: [['code', 'area']],
  condition: [['left'], ['op', 'op'], ['right']],
  wait: [['seconds', 'number']],
  approval: [['message', 'area']],
  'ai.classify': [['input', 'area'], ['labels', 'list'], ['instructions', 'area']],
  'ai.extract': [['input', 'area'], ['fields', 'list']],
  'ai.summarise': [['input', 'area'], ['instructions', 'area']],
  'ai.draft': [['input', 'area'], ['instructions', 'area']],
  'ai.agent': [['task', 'area'], ['tools', 'json']],
};
const OUTPUTS = {
  'ai.classify': () => ['label', 'confidence', 'reason'], 'ai.extract': (p) => p.fields ?? [],
  'ai.summarise': () => ['text'], 'ai.draft': () => ['text'], 'ai.agent': () => ['text'],
  approval: () => ['approved'], 'slack.message': () => ['ts'], 'postgres.query': () => ['rows'],
};
const LABELS = { spreadsheetId: 'Spreadsheet ID', sql: 'SQL', url: 'URL', op: 'Comparison', left: 'Value', right: 'Compare with', seconds: 'Seconds', credential: 'Credential name', retries: 'Retries if it fails' };
const asText = (v) => v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v, null, 2);

// Everything a step can read: trigger fields, then outputs of the steps before it.
function available(id, nodes, edges, triggerFields) {
  const seen = new Set(), queue = [id];
  while (queue.length) {
    const to = queue.pop();
    for (const e of edges) if (e.target === to && !seen.has(e.source)) { seen.add(e.source); queue.push(e.source); }
  }
  const used = JSON.stringify(nodes.map((n) => n.data.spec.params)).matchAll(/\{\{\s*trigger\.([\w.-]+)\s*\}\}/g);
  const trigger = [...new Set([...triggerFields, ...[...used].map((m) => m[1])])].map((f) => 'trigger.' + f);
  const steps = nodes.filter((n) => seen.has(n.id)).flatMap((n) => {
    const out = OUTPUTS[n.data.spec.type]?.(n.data.spec.params);
    return out ? out.map((f) => `steps.${n.id}.${f}`) : [`steps.${n.id}`];
  });
  return [...trigger, ...steps];
}

function Field({ name, kind = 'text', value, onChange, onFocus }) {
  const [draft, setDraft] = useState(null), [bad, setBad] = useState(false);
  const shown = draft ?? (kind === 'list' ? (value ?? []).join(', ') : asText(value));
  const change = (text) => {
    setDraft(text); setBad(false);
    if (text === '') return onChange(undefined);
    if (kind === 'list') return onChange(text.split(',').map((x) => x.trim()).filter(Boolean));
    if (kind === 'number') return onChange(text.startsWith('{{') ? text : Number(text));
    if (kind !== 'json' || text.startsWith('{{')) return onChange(text);
    try { onChange(JSON.parse(text)); } catch { setBad(true); }
  };
  const props = { value: shown, onChange: (e) => change(e.target.value), onFocus: (e) => onFocus(e.target, shown, change), onBlur: () => { if (!bad) setDraft(null); } };
  return <label className="field">{LABELS[name] ?? name[0].toUpperCase() + name.slice(1)}{kind === 'list' && <small className="inline"> comma separated</small>}
    {kind === 'op' ? <select {...props}><option value="">choose</option>{['eq', 'neq', 'gt', 'lt', 'contains'].map((o) => <option key={o}>{o}</option>)}</select>
      : kind === 'area' || kind === 'json' ? <textarea rows="3" {...props} /> : <input {...props} />}
    {bad && <small className="failed">Not valid JSON yet, so it is not applied</small>}
  </label>;
}

export default function NodeForm({ node, nodes, edges, triggerFields, onChange }) {
  const spec = node.data.spec, focused = useRef(null), [custom, setCustom] = useState('');
  const onFocus = (el, text, change) => { focused.current = { el, change }; };
  const insert = (path) => {
    const f = focused.current;
    if (!f || !f.el.isConnected || f.el.tagName === 'SELECT') return;
    const { selectionStart: a, selectionEnd: b, value } = f.el;
    f.change(value.slice(0, a ?? value.length) + `{{${path}}}` + value.slice(b ?? value.length));
    f.el.focus();
  };
  const param = (key, value) => onChange({ ...spec, params: { ...spec.params, [key]: value } });
  return <>
    <p className="hint">Later steps read this one as <code>steps.{spec.id}</code>.</p>
    {(FIELDS[spec.type] ?? []).map(([name, kind]) => <Field key={name} name={name} kind={kind} value={spec.params[name]} onChange={(v) => param(name, v)} onFocus={onFocus} />)}
    <h3 className="sub">Insert data</h3>
    <p className="hint">Click in a box above, then pick a value to drop it in.</p>
    <div className="chips">{available(node.id, nodes, edges, triggerFields).map((path) =>
      <button key={path} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(path)}>{path}</button>)}</div>
 <div className="row"><input aria-label="Other webhook field" placeholder="Other webhook field" value={custom} onChange={(e) => setCustom(e.target.value)} />
      <button onMouseDown={(e) => e.preventDefault()} onClick={() => custom && insert('trigger.' + custom)}>Insert</button></div>
    <h3 className="sub">Settings</h3>
    <Field name="credential" value={spec.credential} onChange={(v) => onChange({ ...spec, credential: v })} onFocus={onFocus} />
    <Field name="retries" kind="number" value={spec.retries} onChange={(v) => onChange({ ...spec, retries: v ?? 2 })} onFocus={onFocus} />
    <p className="hint small">Changes show on the canvas as you type. Press Save to keep them.</p>
  </>;
}
