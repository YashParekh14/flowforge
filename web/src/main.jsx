import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlow, Background, Controls, Handle, Position, useNodesState, useEdgesState, addEdge } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './style.css';
import NodeForm from './NodeForm.jsx';
import { Icon, GROUPS, TYPES, TRIGGERS, typeInfo } from './catalog.jsx';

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
  // A wrong or expired token sends you back to sign in.
  if (res.status === 401) { sessionStorage.removeItem('token'); sessionStorage.setItem('signin', 'That token didn’t work. Check ADMIN_TOKEN in your .env file and try again.'); location.reload(); return new Promise(() => {}); }
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

const STATUS_TEXT = { running: 'Running', succeeded: 'Done', failed: 'Failed', waiting: 'Waiting', skipped: 'Skipped', queued: 'Queued' };
const TRIGGER_ID = '__trigger';
const STEP_Y = 112; // vertical distance between steps

function StepNode({ data, selected }) {
  const info = typeInfo(data.spec.type);
  return <div className={`step g-${info.group} ${data.status ? 'st-' + data.status : ''} ${selected ? 'sel' : ''}`}>
    <Handle type="target" position={Position.Top} />
    <span className="tile"><Icon name={info.icon} /></span>
    <span className="body">
      <span className="title">{info.label}</span>
      <span className="sum">{info.sum(data.spec.params ?? {})}</span>
      <span className="ref">{data.spec.id}</span>
    </span>
    {data.status && <span className="badge">{STATUS_TEXT[data.status] ?? data.status}</span>}
    <Handle type="source" position={Position.Bottom} />
  </div>;
}
function TriggerNode({ data, selected }) {
  const t = TRIGGERS[data.trigger.type] ?? TRIGGERS.manual;
  return <div className={`step g-trigger ${data.live ? 'st-succeeded' : ''} ${selected ? 'sel' : ''}`}>
    <span className="tile"><Icon name={t.icon} /></span>
    <span className="body"><span className="title">{t.label}</span><span className="sum">{t.sum(data.trigger)}</span><span className="ref">trigger</span></span>
    <Handle type="source" position={Position.Bottom} isConnectable={false} />
  </div>;
}
const nodeTypes = { step: StepNode, trigger: TriggerNode };

// Older or generated workflows may place steps closer than a card is wide, so spread them out to leave room for the wires.
// Flows read top to bottom. A layout saved left to right is turned on its side.
function spaced(nodes) {
  let pos = nodes.map((n, i) => n.position ?? { x: 0, y: i * STEP_Y });
  const range = (k) => Math.max(0, ...pos.map((p) => p[k])) - Math.min(0, ...pos.map((p) => p[k]));
  if (range('x') > range('y')) pos = pos.map((p) => ({ x: p.y, y: p.x }));
  const gap = (vals, min) => { const u = [...new Set(vals)].sort((a, b) => a - b); let g = Infinity; for (let i = 1; i < u.length; i++) g = Math.min(g, u[i] - u[i - 1]); return g > 0 && g !== Infinity ? min / g : 1; };
  const kx = Math.max(gap(pos.map((p) => p.x), 260), 0), ky = gap(pos.map((p) => p.y), STEP_Y);
  return pos.map((p) => ({ x: p.x * kx, y: p.y * ky }));
}
const toFlow = (def) => [
  spaced(def.nodes).map((position, i) => ({ id: def.nodes[i].id, type: 'step', position, data: { spec: def.nodes[i] } })),
  def.edges.map((e, i) => ({ id: 'e' + i, source: e.from, target: e.to, label: e.branch, data: { branch: e.branch } })),
];

function Library({ onAdd, onClose }) {
  return <nav className="library" aria-label="Steps you can add">
    <div className="libhead"><h2>Add a step</h2><button className="ghost" onClick={onClose} aria-label="Close">Close</button></div>
    {GROUPS.map((g) => <section key={g.id}>
      <h3>{g.name}</h3>
      {Object.entries(TYPES).filter(([, t]) => t.group === g.id).map(([type, t]) =>
        <button key={type} className={`lib g-${g.id}`} onClick={() => onAdd(type)} title={t.blurb}>
          <span className="tile"><Icon name={t.icon} size={16} /></span><span><b>{t.label}</b><small>{t.blurb}</small></span>
        </button>)}
    </section>)}
  </nav>;
}

function Editor({ say }) {
  const [list, setList] = useState(null);
  const [wf, setWf] = useState({ name: 'Untitled', active: false, trigger: { type: 'manual' } });
  const [nodes, setNodes, onNodesBase] = useNodesState([]), [edges, setEdges, onEdgesBase] = useEdgesState([]);
  const [sel, setSel] = useState(null), [fields, setFields] = useState([]), [flow, setFlow] = useState(null), [prompt, setPrompt] = useState(''), [busy, setBusy] = useState('');
  const [run, setRun] = useState(null); // { id, status, steps }
  const [lib, setLib] = useState(false);
  const [ver, setVer] = useState(0); // remounts the canvas so each opened workflow is framed to fit
  const load = () => api('/workflows').then((l) => { setList(l); return l; }).catch(say);
  useEffect(() => {
    // Open a workflow straight away, so the canvas never starts empty.
    load().then((l) => { if (!l?.length) return; const w = l.find((x) => x.name === 'Hot lead reply drafting') ?? l[0]; open(w); });
  }, []);
  useEffect(() => { setFields([]); if (wf.id) api(`/workflows/${wf.id}/fields`).then((r) => setFields(r.trigger)).catch(() => {}); }, [wf.id, sel?.node]);
  const fit = () => setTimeout(() => flow?.fitView({ padding: '7%', maxZoom: 1, duration: 300 }), 200);

  const show = (name, def, rest = {}) => {
    const [n, e] = toFlow(def); setNodes(n); setEdges(e); setSel(null); setRun(null); setVer((v) => v + 1);
    setWf({ name, active: false, ...rest, trigger: def.trigger ?? { type: 'manual' } });
  };
  const open = (w) => show(w.name, w.definition, { id: w.id, key: w.webhook_key, active: w.active });
  const definition = () => ({ trigger: wf.trigger,
    nodes: nodes.map((n) => ({ ...n.data.spec, position: n.position })),
    edges: edges.map((e) => ({ from: e.source, to: e.target, ...(e.data?.branch ? { branch: e.data.branch } : {}) })) });
  const save = async () => {
    const row = await api(wf.id ? '/workflows/' + wf.id : '/workflows', wf.id ? 'PUT' : 'POST', { name: wf.name, active: wf.active, definition: definition() });
    setWf((w) => ({ ...w, id: row.id, key: row.webhook_key })); load(); return row;
  };
  const guard = (label, fn) => async () => { setBusy(label); try { await fn(); } catch (e) { say(e); } finally { setBusy(''); } };

  // Follow a run on the canvas until it finishes.
  const runRef = useRef(null);
  useEffect(() => {
    if (!run?.id || ['succeeded', 'failed'].includes(run.status)) return;
    runRef.current = run.id;
    const t = setInterval(async () => {
      try {
        const [all, detail] = await Promise.all([api('/runs'), api('/runs/' + run.id)]);
        if (runRef.current !== run.id) return;
        const r = all.find((x) => x.id === run.id);
        setRun({ id: run.id, status: r?.status ?? 'queued', error: r?.error, steps: detail.steps });
      } catch (e) { say(e); }
    }, DEMO ? 350 : 900);
    return () => clearInterval(t);
  }, [run?.id, run?.status]);
  const startRun = guard('run', async () => {
    const row = await save();
    const { runId } = await api(`/workflows/${row.id}/run`, 'POST', {});
    setSel(null); setRun({ id: runId, status: 'queued', steps: [] });
  });
  const decide = (token, approved) => api('/approvals/' + token, 'POST', { approved }).then(() => setRun((r) => ({ ...r, status: 'running' }))).catch(say);

  const add = (type) => {
    let i = 1; const stem = type.split('.').pop(); while (nodes.some((n) => n.id === stem + i)) i++;
    const spec = { id: stem + i, type, params: {}, retries: 2 };
    const last = nodes.reduce((m, n) => (!m || n.position.y > m.position.y ? n : m), null);
    const position = last ? { x: last.position.x, y: last.position.y + STEP_Y } : { x: 0, y: 0 };
    setNodes([...nodes, { id: spec.id, type: 'step', position, data: { spec } }]);
    setSel({ node: spec.id }); setLib(false); fit();
  };
  const update = (spec) => setNodes((all) => all.map((n) => n.id === sel.node ? { ...n, data: { ...n.data, spec } } : n));
  const remove = () => {
    if (sel?.node) { setNodes(nodes.filter((n) => n.id !== sel.node)); setEdges(edges.filter((e) => e.source !== sel.node && e.target !== sel.node)); }
    if (sel?.edge) setEdges(edges.filter((e) => e.id !== sel.edge));
    setSel(null);
  };
  const branch = (b) => setEdges(edges.map((e) => e.id === sel.edge ? { ...e, label: b || undefined, data: { branch: b || undefined } } : e));
  const connect = useCallback((c) => setEdges((es) => addEdge({ ...c, data: {} }, es)), []);
  // The start card isn't in state, so keep its measured size here; otherwise the canvas keeps it hidden.
  const [tdim, setTdim] = useState(null);
  const onNodes = (cs) => { const d = cs.getForNode?.(TRIGGER_ID)?.find((c) => c.type === 'dimensions'); if (d?.dimensions) setTdim(d.dimensions); onNodesBase(cs); };
  useEffect(() => { if (flow) fit(); }, [flow, ver, !!run]); // reframe when the run strip opens or closes
  const onEdges = onEdgesBase;

  // What the canvas shows: the steps, a start card for the trigger, and run status on each.
  const status = useMemo(() => Object.fromEntries((run?.steps ?? []).map((s) => [s.node_id, s.status])), [run]);
  const view = useMemo(() => {
    const roots = nodes.filter((n) => !edges.some((e) => e.target === n.id));
    const anchor = roots.length ? roots : nodes;
    const y = anchor.length ? Math.min(...anchor.map((n) => n.position.y)) - STEP_Y : -STEP_Y;
    const x = anchor.length ? anchor.reduce((a, n) => a + n.position.x, 0) / anchor.length : 0;
    const live = !!run, settled = ['succeeded', 'failed'].includes(run?.status); // wires stop moving once the run ends
    const trigger = { id: TRIGGER_ID, type: 'trigger', position: { x, y }, measured: tdim ?? { width: 212, height: 66 }, draggable: false, deletable: false, selected: sel?.trigger === true, data: { trigger: wf.trigger, live } };
    const vNodes = [trigger, ...nodes.map((n) => ({ ...n, selected: sel?.node === n.id, data: { ...n.data, status: status[n.id] } }))];
    const lit = (id) => ['succeeded', 'waiting', 'running'].includes(status[id]);
    const vEdges = [
      ...roots.map((n) => ({ id: 't-' + n.id, source: TRIGGER_ID, target: n.id, deletable: false, selectable: false, className: live ? (settled ? 'live done' : 'live') : '' })),
      ...edges.map((e) => ({ ...e, selected: sel?.edge === e.id, className: status[e.source] === 'succeeded' && lit(e.target) ? (settled ? 'live done' : 'live') : status[e.target] === 'skipped' ? 'dim' : '' })),
    ];
    return [vNodes, vEdges];
  }, [nodes, edges, wf.trigger, status, sel, run, tdim]);

  const waiting = run?.steps?.find((s) => s.status === 'waiting' && s.approval_token);
  const done = run?.steps?.filter((s) => s.status === 'succeeded').length ?? 0;
  const selNode = sel?.node && nodes.find((n) => n.id === sel.node);
  const selEdge = sel?.edge && edges.find((e) => e.id === sel.edge);

  return <div className="editor">
    <div className="toolbar">
      <label className="picker"><span className="sr">Workflow</span>
        <select value={wf.id ?? ''} onChange={(ev) => { const w = list?.find((x) => x.id === ev.target.value); w ? open(w) : show('Untitled', { trigger: { type: 'manual' }, nodes: [], edges: [] }); }}>
          <option value="">New workflow</option>{(list ?? []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </label>
      <input className="name" aria-label="Workflow name" value={wf.name} onChange={(e) => setWf({ ...wf, name: e.target.value })} />
      <label className="toggle"><input type="checkbox" checked={wf.active} onChange={(e) => setWf({ ...wf, active: e.target.checked })} /><span />Active</label>
      <button onClick={() => setLib(!lib)} aria-expanded={lib}><span aria-hidden="true">+</span> Add step</button>
      <span className="grow" />
      {wf.key && wf.trigger.type === 'webhook' && !DEMO && <code className="hook" title="Webhook address">/hooks/{wf.key}</code>}
      <button disabled={!!busy} onClick={guard('save', async () => { await save(); say('Saved'); })}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
      <button className="primary" disabled={!!busy || !nodes.length} onClick={startRun}><Icon name="bolt" size={15} />{busy === 'run' ? 'Starting…' : 'Run'}</button>
    </div>

    <div className="work">
      <div className="canvas">
        {run && <div className={`runbar r-${run.status}`} role="status">
          <span className="dot" />
          <span className="what">{run.status === 'waiting' ? 'Waiting for your approval' : run.status === 'succeeded' ? 'Run finished' : run.status === 'failed' ? 'Run failed' : 'Running'}
            <small>{run.status === 'failed' ? run.error : `${done} of ${nodes.length} steps done`}</small></span>
          {waiting && <><span className="ask">{String(waiting.input?.message ?? '').slice(0, 140)}{String(waiting.input?.message ?? '').length > 140 ? '…' : ''}</span>
            <button className="primary" onClick={() => decide(waiting.approval_token, true)}>Approve</button>
            <button onClick={() => decide(waiting.approval_token, false)}>Reject</button></>}
          {['succeeded', 'failed'].includes(run.status) && <button className="ghost" onClick={() => setRun(null)}>Clear</button>}
        </div>}
        <div className="flowwrap">
        {lib && <Library onAdd={add} onClose={() => setLib(false)} />}
        <ReactFlow key={ver} fitView fitViewOptions={{ padding: '7%', maxZoom: 1 }} onInit={setFlow} nodes={view[0]} edges={view[1]} nodeTypes={nodeTypes} onNodesChange={onNodes} onEdgesChange={onEdges} onConnect={connect}
          onNodeClick={(_, n) => setSel(n.id === TRIGGER_ID ? { trigger: true } : { node: n.id })} onEdgeClick={(_, e) => !e.id.startsWith('t-') && setSel({ edge: e.id })}
          onPaneClick={() => setSel(null)} defaultEdgeOptions={{ type: 'smoothstep' }} proOptions={{ hideAttribution: true }} minZoom={0.3}>
          <Background gap={22} size={1.5} color="#c3c7e8" />
          <Controls showInteractive={false} />
        </ReactFlow>
        {!nodes.length && <div className="empty"><b>Start with a step</b><p>Press Add step, or describe the whole workflow on the right and let AI draft it.</p></div>}
        </div>
      </div>

      <aside className="inspector">
        {selNode ? <>
          <div className={`head g-${typeInfo(selNode.data.spec.type).group}`}><span className="tile"><Icon name={typeInfo(selNode.data.spec.type).icon} /></span>
            <div><h2>{typeInfo(selNode.data.spec.type).label}</h2><p>{typeInfo(selNode.data.spec.type).blurb}</p></div></div>
          {status[selNode.id] && <StepResult step={run.steps.find((s) => s.node_id === selNode.id)} />}
          <NodeForm key={sel.node} node={selNode} nodes={nodes} edges={edges} triggerFields={fields} onChange={update} />
          <button className="danger" onClick={remove}>Delete step</button>
        </> : selEdge ? <>
          <h2>Connection</h2>
          <p className="hint">Leave the branch empty to always continue. Set it to follow only one outcome, such as <i>hot</i>, <i>approved</i> or <i>true</i>.</p>
          <label className="field">Branch<input autoFocus value={selEdge.data?.branch ?? ''} onChange={(e) => branch(e.target.value)} placeholder="Always continue" /></label>
          <button className="danger" onClick={remove}>Delete connection</button>
        </> : sel?.trigger ? <>
          <h2>How it starts</h2>
          <div className="segment" role="radiogroup">{Object.entries(TRIGGERS).map(([k, t]) =>
            <button key={k} role="radio" aria-checked={wf.trigger.type === k} className={wf.trigger.type === k ? 'on' : ''} onClick={() => setWf({ ...wf, trigger: { type: k } })}><Icon name={t.icon} size={15} />{t.label}</button>)}</div>
          {wf.trigger.type === 'cron' && <label className="field">Schedule (cron)<input placeholder="0 9 * * 1-5" value={wf.trigger.cron ?? ''} onChange={(e) => setWf({ ...wf, trigger: { type: 'cron', cron: e.target.value } })} /><small>For example 0 9 * * 1-5 is 9:00 on weekdays.</small></label>}
          {wf.trigger.type === 'webhook' && <p className="hint">{DEMO ? 'In the full app, saving gives this workflow its own address. Anything posted to it starts a run.' : wf.key ? <>Post JSON to <code>/hooks/{wf.key}</code> to start a run.</> : 'Save to get this workflow’s address.'}</p>}
        </> : <>
          <h2>Build with AI</h2>
          <p className="hint">Describe what should happen, in your own words. AI drafts the steps, and you review them before saving.</p>
          {DEMO && <div className="samples"><p className="hint">This demo replays drafts Claude made for these requests:</p>
            {demoPrompts.map((p) => <button key={p} className={prompt === p ? 'sample on' : 'sample'} onClick={() => setPrompt(p)}>{p}</button>)}</div>}
          <textarea rows="5" aria-label="Describe a workflow" placeholder="When a lead comes in, score it, and if it’s hot draft a reply for me to approve…" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <button className="primary wide" disabled={!!busy || !prompt} onClick={guard('gen', async () => { const g = await api('/generate', 'POST', { prompt }); show(g.name, g.definition); say('Draft ready. Check each step, then save.'); })}>{busy === 'gen' ? 'Drafting…' : 'Draft workflow'}</button>
          <p className="hint small">Tip: click any step on the canvas to edit it, or drag from one terminal to another to connect steps.</p>
        </>}
      </aside>
    </div>
  </div>;
}

function StepResult({ step }) {
  if (!step) return null;
  return <details className={`result st-${step.status}`} open={step.status === 'failed'}>
    <summary>Last run: {STATUS_TEXT[step.status] ?? step.status}{step.attempts > 1 ? ` after ${step.attempts} attempts` : ''}</summary>
    <pre>{JSON.stringify(step.error ? { error: step.error } : { output: step.output }, null, 2)}</pre>
  </details>;
}

const dur = (a, b) => { if (!a || !b) return ''; const s = (new Date(b) - new Date(a)) / 1000; return s < 60 ? `${s.toFixed(1)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`; };
const when = (t) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function Runs({ say }) {
  const [runs, setRuns] = useState(null), [open, setOpen] = useState(null), [steps, setSteps] = useState([]);
  const load = () => { api('/runs').then((r) => { setRuns(r); if (!open && r.length) setOpen(r[0].id); }).catch(say); if (open) api('/runs/' + open).then((r) => setSteps(r.steps)).catch(say); };
  useEffect(() => { load(); const t = setInterval(load, 2000); return () => clearInterval(t); }, [open]);
  const act = (path, body) => api(path, 'POST', body).then(load).catch(say);
  const cur = runs?.find((r) => r.id === open);
  if (runs && !runs.length) return <div className="page"><div className="empty static"><b>No runs yet</b><p>Open the editor and press Run, or send data to a webhook workflow.</p></div></div>;
  return <div className="page runs">
    <ul className="runlist" aria-label="Runs">
      {(runs ?? []).map((r) => <li key={r.id}><button className={open === r.id ? 'on' : ''} onClick={() => { setSteps([]); setOpen(r.id); }}>
        <span className={`dot r-${r.status}`} /><span className="rname">{r.name}</span>
        <small>{when(r.created_at)}{r.finished_at ? ', took ' + dur(r.created_at, r.finished_at) : ''}</small></button></li>)}
    </ul>
    <section className="rundetail">
      {cur && <>
        <header><div><h2>{cur.name}</h2><p className={`r-${cur.status}`}>{STATUS_TEXT[cur.status] ?? cur.status}{cur.error ? ': ' + cur.error : ''}</p></div>
          {cur.status === 'failed' && <button onClick={() => act(`/runs/${cur.id}/replay`, {})}>Replay from failed step</button>}</header>
        <ol className="timeline">
          {steps.map((s) => { return <li key={s.node_id} className={`st-${s.status}`}>
            <span className="mark" />
            <details open={s.status === 'failed' || s.status === 'waiting'}>
              <summary><b>{s.node_id}</b><span className="pill">{STATUS_TEXT[s.status] ?? s.status}</span>{s.attempts > 1 && <small>{s.attempts} attempts</small>}{(s.input_tokens || s.output_tokens) ? <small>{s.input_tokens + s.output_tokens} tokens</small> : null}</summary>
              {s.status !== 'skipped' && <pre>{JSON.stringify({ input: s.input, output: s.output, ...(s.error ? { error: s.error } : {}) }, null, 2)}</pre>}
              {s.status === 'waiting' && s.approval_token && <div className="approve"><p>{s.input?.message}</p>
                <button className="primary" onClick={() => act('/approvals/' + s.approval_token, { approved: true })}>Approve</button> <button onClick={() => act('/approvals/' + s.approval_token, { approved: false })}>Reject</button></div>}
            </details>
          </li>; })}
          {!steps.length && <li className="pending"><span className="mark" /><p>Waiting for the first step…</p></li>}
        </ol>
      </>}
    </section>
  </div>;
}

function Dashboard({ say }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { api('/stats').then(setRows).catch(say); }, []);
  if (!rows) return <div className="page" />;
  const sum = (k) => rows.reduce((a, r) => a + (r[k] ?? 0), 0);
  const runs = sum('runs'), failed = sum('failed'), cost = rows.some((r) => r.cost_usd != null) ? sum('cost_usd') : null;
  return <div className="page dash">
    <dl className="totals">
      <div><dt>Runs</dt><dd>{runs}</dd></div>
      <div><dt>Succeeded</dt><dd>{runs ? Math.round(100 * (runs - failed) / runs) : 0}%</dd></div>
      <div><dt>AI tokens</dt><dd>{(sum('input_tokens') + sum('output_tokens')).toLocaleString('en-GB')}</dd></div>
      <div><dt>AI cost</dt><dd>{cost == null ? 'Not set' : '$' + cost.toFixed(4)}</dd></div>
    </dl>
    <table>
      <thead><tr><th>Workflow</th><th className="num">Runs</th><th>Failures</th><th className="num">Tokens in / out</th><th className="num">Cost</th></tr></thead>
      <tbody>{rows.map((r) => { const pct = r.runs ? Math.round(100 * r.failed / r.runs) : 0; return <tr key={r.name}>
        <td>{r.name}</td><td className="num">{r.runs}</td>
        <td><span className="meter" aria-label={`${pct}% failed`}><i style={{ width: pct + '%' }} /></span>{pct}%</td>
        <td className="num">{r.input_tokens.toLocaleString('en-GB')} / {r.output_tokens.toLocaleString('en-GB')}</td>
        <td className="num">{r.cost_usd == null ? 'Not set' : '$' + r.cost_usd.toFixed(4)}</td></tr>; })}</tbody>
    </table>
  </div>;
}

function App() {
  const [tab, setTab] = useState('Editor'), [msg, setMsg] = useState(''), [ok, setOk] = useState(DEMO || !!token()), [value, setValue] = useState('');
  const say = (m) => { setMsg(String(m?.message ?? m)); clearTimeout(say.t); say.t = setTimeout(() => setMsg(''), 4000); };
  const retry = sessionStorage.getItem('signin');
  if (!ok) return <div className="signin"><form onSubmit={(e) => { e.preventDefault(); sessionStorage.removeItem('signin'); sessionStorage.setItem('token', value.trim().replace(/^ADMIN_TOKEN=/, '')); setOk(true); }}>
    <h1><Logo />FlowForge</h1>{retry && <p className="signin-error" role="alert">{retry}</p>}<label className="field">Admin token<input type="password" autoFocus value={value} onChange={(e) => setValue(e.target.value)} /><small>It’s ADMIN_TOKEN in your .env file.</small></label><button className="primary wide">Sign in</button></form></div>;
  const Page = { Editor, Runs, Dashboard }[tab];
  return <div className="app">
    {DEMO && <div className="demo">This is a live demo built from real runs. Nothing you do here is sent or saved. <a href="https://github.com/YashParekh14/flowforge">See the code on GitHub</a></div>}
    <header className="top">
      <span className="brand"><Logo />FlowForge</span>
      <nav className="tabs">{['Editor', 'Runs', 'Dashboard'].map((t) => <button key={t} aria-current={t === tab ? 'page' : undefined} className={t === tab ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</nav>
    </header>
    {msg && <div className="toast" role="status" onClick={() => setMsg('')}>{msg}</div>}
    <Page say={say} />
  </div>;
}
function Logo() {
  return <svg className="logo" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="4" width="7" height="6" rx="1.5" fill="currentColor" /><rect className="hot" x="15" y="14" width="7" height="6" rx="1.5" fill="currentColor" /><path d="M9 7h3.5a2 2 0 0 1 2 2v6a2 2 0 0 0 2 2" fill="none" stroke="currentColor" strokeWidth="2" /></svg>;
}
createRoot(document.getElementById('root')).render(<App />);
