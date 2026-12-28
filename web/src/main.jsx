import React, { useEffect, useState, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlow, Background, Controls, useNodesState, useEdgesState, addEdge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './style.css';
import NodeForm from './NodeForm.jsx';

// Public demo build: no server, recorded data, nothing is sent or saved.
const DEMO = import.meta.env.VITE_DEMO === '1';
// Loaded only in the demo build, so normal builds carry no demo code or data.
const demo = DEMO ? await import('./demo.js') : null;
const demoPrompts = demo?.demoPrompts ?? [];

// Token is kept for this tab only.
const token = () => sessionStorage.getItem('token') ?? '';
async function api(path, method = 'GET', body) {
  if (DEMO) return demo.demoApi(path, method, body);
  const res = await fetch('/api' + path, { method, headers: { authorization: 'Bearer ' + token(), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}
const toFlow = (def) => [
  def.nodes.map((n, i) => ({ id: n.id, sourcePosition: 'right', targetPosition: 'left', position: n.position ?? { x: i * 240, y: 0 }, data: { label: `${n.id} · ${n.type}`, spec: n } })),
  def.edges.map((e, i) => ({ id: 'e' + i, source: e.from, target: e.to, label: e.branch, data: { branch: e.branch } })),
];

function Editor({ say }) {
  const [list, setList] = useState([]), [types, setTypes] = useState([]);
  const [wf, setWf] = useState({ name: 'Untitled', active: false, trigger: { type: 'manual' } });
  const [nodes, setNodes, onNodes] = useNodesState([]), [edges, setEdges, onEdges] = useEdgesState([]);
  const [sel, setSel] = useState(null), [fields, setFields] = useState([]), [flow, setFlow] = useState(null), [prompt, setPrompt] = useState(''), [busy, setBusy] = useState(false);
  const load = () => api('/workflows').then(setList).catch(say);
  useEffect(() => { load(); api('/node-types').then(setTypes).catch(say); }, []);
  useEffect(() => { setFields([]); if (wf.id) api(`/workflows/${wf.id}/fields`).then((r) => setFields(r.trigger)).catch(say); }, [wf.id, sel?.node]);
  const fit = () => setTimeout(() => flow?.fitView({ padding: 0.1, maxZoom: 1.2 }), 50);

  const show = (name, def, rest = {}) => {
    const [n, e] = toFlow(def); setNodes(n); setEdges(e); setSel(null);
    setWf({ name, active: false, ...rest, trigger: def.trigger });
    fit();
  };
  const definition = () => ({ trigger: wf.trigger,
    nodes: nodes.map((n) => ({ ...n.data.spec, position: n.position })),
    edges: edges.map((e) => ({ from: e.source, to: e.target, ...(e.data?.branch ? { branch: e.data.branch } : {}) })) });
  const save = async () => {
    const row = await api(wf.id ? '/workflows/' + wf.id : '/workflows', wf.id ? 'PUT' : 'POST', { name: wf.name, active: wf.active, definition: definition() });
    setWf({ ...wf, id: row.id, key: row.webhook_key }); load(); say('Saved'); return row;
  };
  const guard = (fn) => async () => { setBusy(true); try { await fn(); } catch (e) { say(e); } finally { setBusy(false); } };
  const add = (type) => {
    let i = 1; const stem = type.split('.').pop(); while (nodes.some((n) => n.id === stem + i)) i++;
    const spec = { id: stem + i, type, params: {}, retries: 2 };
    const last = nodes.reduce((m, n) => (!m || n.position.x > m.position.x ? n : m), null);
    const position = last ? { x: last.position.x + 240, y: last.position.y } : { x: 0, y: 0 };
    setNodes([...nodes, { id: spec.id, sourcePosition: 'right', targetPosition: 'left', position, data: { label: `${spec.id} · ${type}`, spec } }]);
    setSel({ node: spec.id }); fit();
  };
  const pickNode = (_, n) => setSel({ node: n.id });
  const update = (spec) => setNodes((all) => all.map((n) => n.id === sel.node ? { ...n, data: { ...n.data, spec } } : n));
  const branch = (b) => setEdges(edges.map((e) => e.id === sel.edge ? { ...e, label: b, data: { branch: b } } : e));
  const connect = useCallback((c) => setEdges((es) => addEdge({ ...c, data: {} }, es)), []);

  return <>
    <header>
      <select value={wf.id ?? ''} onChange={(ev) => { const w = list.find((x) => x.id === ev.target.value); w ? show(w.name, w.definition, { id: w.id, key: w.webhook_key, active: w.active }) : show('Untitled', { trigger: { type: 'manual' }, nodes: [], edges: [] }); }}>
        <option value="">New workflow</option>{list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
      <input value={wf.name} onChange={(e) => setWf({ ...wf, name: e.target.value })} />
      <select value={wf.trigger.type} onChange={(e) => setWf({ ...wf, trigger: { type: e.target.value } })}><option>manual</option><option>webhook</option><option>cron</option></select>
      {wf.trigger.type === 'cron' && <input placeholder="0 9 * * *" value={wf.trigger.cron ?? ''} onChange={(e) => setWf({ ...wf, trigger: { type: 'cron', cron: e.target.value } })} />}
      <label><input type="checkbox" checked={wf.active} onChange={(e) => setWf({ ...wf, active: e.target.checked })} /> Active</label>
      <button onClick={guard(save)}>Save</button>
      <button className="primary" disabled={busy} onClick={guard(async () => { const row = await save(); await api(`/workflows/${row.id}/run`, 'POST', {}); say('Run queued: see Runs'); })}>Run</button>
      {wf.key && wf.trigger.type === 'webhook' && <code>/hooks/{wf.key}</code>}
    </header>
    <div className="grid">
      <ReactFlow onInit={setFlow} nodes={nodes} edges={edges} onNodesChange={onNodes} onEdgesChange={onEdges} onConnect={connect} onNodeClick={pickNode} onEdgeClick={(_, e) => setSel({ edge: e.id })} fitView><Background /><Controls /></ReactFlow>
      <aside>
        {DEMO && <><p className="note">Demo: Generate shows workflows Claude produced for these prompts in real runs. Pick one:</p>
          {demoPrompts.map((p) => <button key={p} className="sample" onClick={() => setPrompt(p)}>{p}</button>)}</>}
        <textarea rows="3" placeholder="Describe a workflow in plain English" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        <button className="primary" disabled={busy || !prompt} onClick={guard(async () => { const g = await api('/generate', 'POST', { prompt }); show(g.name, g.definition); say('Draft generated. Review it, then save.'); })}>{busy ? 'Working…' : 'Generate'}</button>
        <hr />
        <select value="" onChange={(e) => add(e.target.value)}><option value="">+ Add node</option>{types.map((t) => <option key={t.type}>{t.type}</option>)}</select>
        {sel?.node && nodes.some((n) => n.id === sel.node) && <NodeForm key={sel.node} node={nodes.find((n) => n.id === sel.node)} nodes={nodes} edges={edges} triggerFields={fields} onChange={update} />}
        {sel?.edge && <><p>Branch for this connection</p><input value={edges.find((e) => e.id === sel.edge)?.data?.branch ?? ''} onChange={(e) => branch(e.target.value)} placeholder="true, approved, hot…" /></>}
        <p>Select a node or line, then press Backspace to delete it.</p>
      </aside>
    </div>
  </>;
}

function Runs({ say }) {
  const [runs, setRuns] = useState([]), [open, setOpen] = useState(null), [steps, setSteps] = useState([]);
  const load = () => { api('/runs').then(setRuns).catch(say); if (open) api('/runs/' + open).then((r) => setSteps(r.steps)).catch(say); };
  useEffect(() => { load(); const t = setInterval(load, 2000); return () => clearInterval(t); }, [open]);
  const act = (path, body) => api(path, 'POST', body).then(load).catch(say);
  return <main><table><thead><tr><th>Workflow</th><th>Status</th><th>Started</th><th /></tr></thead><tbody>
    {runs.map((r) => <React.Fragment key={r.id}>
      <tr onClick={() => { setSteps([]); setOpen(open === r.id ? null : r.id); }}><td>{r.name}</td><td className={r.status}>{r.status}</td><td>{new Date(r.created_at).toLocaleString('en-GB')}</td>
        <td>{r.status === 'failed' && <button onClick={(e) => { e.stopPropagation(); act(`/runs/${r.id}/replay`, {}); }}>Replay</button>}</td></tr>
      {open === r.id && <tr><td colSpan="4">{steps.map((s) => <details key={s.node_id}><summary><b>{s.node_id}</b> <span className={s.status}>{s.status}</span> · attempts {s.attempts}</summary>
        <pre>{JSON.stringify({ input: s.input, output: s.output, error: s.error }, null, 2)}</pre></details>)}
        {steps.filter((s) => s.status === 'waiting' && s.approval_token).map((s) => <p key={s.node_id}>{s.input.message}<br />
          <button className="primary" onClick={() => act('/approvals/' + s.approval_token, { approved: true })}>Approve</button> <button onClick={() => act('/approvals/' + s.approval_token, { approved: false })}>Reject</button></p>)}</td></tr>}
    </React.Fragment>)}
  </tbody></table></main>;
}

function Dashboard({ say }) {
  const [rows, setRows] = useState([]);
  useEffect(() => { api('/stats').then(setRows).catch(say); }, []);
  return <main><table><thead><tr><th>Workflow</th><th>Runs</th><th>Failure rate</th><th>Tokens in / out</th><th>Estimated cost</th></tr></thead><tbody>
    {rows.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.runs}</td><td>{Math.round(100 * r.failed / r.runs)}%</td><td>{r.input_tokens} / {r.output_tokens}</td><td>{r.cost_usd == null ? 'price not set' : '$' + r.cost_usd.toFixed(4)}</td></tr>)}
  </tbody></table></main>;
}

function App() {
  const [tab, setTab] = useState('Editor'), [msg, setMsg] = useState(''), [ok, setOk] = useState(DEMO || !!token()), [value, setValue] = useState('');
  const say = (m) => setMsg(String(m?.message ?? m));
  if (!ok) return <main><form onSubmit={(e) => { e.preventDefault(); sessionStorage.setItem('token', value); setOk(true); }}>
    <p>Enter the ADMIN_TOKEN from your .env</p><input type="password" value={value} onChange={(e) => setValue(e.target.value)} /> <button>Open</button></form></main>;
  const Page = { Editor, Runs, Dashboard }[tab];
  return <>{DEMO && <div className="demo">Live demo with data recorded from real runs. Nothing here is sent or saved. <a href="https://github.com/YashParekh14/flowforge">Source on GitHub</a></div>}
    <header><b>FlowForge</b>{['Editor', 'Runs', 'Dashboard'].map((t) => <button key={t} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</header>
    {msg && <div className="msg" onClick={() => setMsg('')}>{msg}</div>}<Page say={say} /></>;
}
createRoot(document.getElementById('root')).render(<App />);
