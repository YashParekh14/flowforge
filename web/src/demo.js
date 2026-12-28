// Demo mode (VITE_DEMO=1): the whole API runs in the browser on data recorded
// from real runs. Nothing is sent anywhere and nothing is saved between visits.
import recorded from './demo-data.json';

const clone = (x) => structuredClone(x);
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const PRICE = { input: 2, output: 10 }; // USD per million tokens, claude-sonnet-5-6

const state = {
  nodeTypes: recorded.nodeTypes,
  workflows: clone(recorded.workflows),
  runs: clone(recorded.runs).map((r) => ({ ...r, workflow_id: r.workflow_id ?? recorded.workflows.find((w) => w.name === r.name)?.id })),
};
// One finished recorded run per workflow is the script a new demo run replays.
const scripts = {};
for (const r of recorded.runs) { // newest first, so the latest version of each workflow is replayed
  const wf = r.workflow_id ?? recorded.workflows.find((w) => w.name === r.name)?.id;
  if (wf && r.status === 'succeeded' && !scripts[wf]) scripts[wf] = r;
}

function fail(message) { throw new Error(message); }
const byId = (id) => state.runs.find((r) => r.id === id) ?? fail('run not found');

// Replays a recorded run step by step. An approval step pauses until Approve or Reject.
function startRun(wfId) {
  const script = scripts[wfId];
  if (!script) fail('In the demo, only workflows with a recorded run can be run. Try "Hot lead reply drafting".');
  const wf = state.workflows.find((w) => w.id === wfId);
  const run = { id: uid(), workflow_id: wfId, name: wf.name, status: 'running', error: null, created_at: now(), finished_at: null,
    trigger: clone(script.trigger ?? {}), steps: [], queue: clone(script.steps).map((s) => ({ ...s, approval_token: null })) };
  state.runs.unshift(run);
  advance(run);
  return run.id;
}
function advance(run) {
  const next = run.queue.shift();
  if (!next) { run.status = 'succeeded'; run.finished_at = now(); return; }
  setTimeout(() => {
    const isApproval = state.workflows.find((w) => w.id === run.workflow_id)?.definition.nodes.find((n) => n.id === next.node_id)?.type === 'approval';
    if (isApproval) {
      run.status = 'waiting';
      run.steps.push({ ...next, status: 'waiting', output: null, approval_token: uid(), started_at: now(), finished_at: null, recorded: next.output });
      return;
    }
    run.steps.push({ ...next, started_at: now(), finished_at: now() });
    advance(run);
  }, 700);
}
function decide(token, approved) {
  for (const run of state.runs) {
    const step = run.steps?.find((s) => s.approval_token === token && s.status === 'waiting');
    if (!step) continue;
    Object.assign(step, { status: 'succeeded', output: { ...(step.recorded ?? {}), approved }, approval_token: null, finished_at: now() });
    run.status = 'running';
    if (!approved) {
      // Steps on the approved branch are skipped after a rejection.
      run.steps.push(...run.queue.map((s) => ({ ...s, status: 'skipped', output: null, input: null, attempts: 0 })));
      run.queue = [];
    }
    advance(run);
    return true;
  }
  return false;
}
function stats() {
  const rows = state.workflows.map((w) => {
    const runs = state.runs.filter((r) => r.workflow_id === w.id);
    const steps = runs.flatMap((r) => r.steps ?? []);
    const input_tokens = steps.reduce((a, s) => a + (s.input_tokens ?? 0), 0), output_tokens = steps.reduce((a, s) => a + (s.output_tokens ?? 0), 0);
    return { name: w.name, runs: runs.length, failed: runs.filter((r) => r.status === 'failed').length, input_tokens, output_tokens,
      cost_usd: (input_tokens * PRICE.input + output_tokens * PRICE.output) / 1e6 };
  });
  return rows.filter((r) => r.runs).sort((a, b) => b.runs - a.runs);
}
// Picks the recorded generation whose prompt shares the most words with the one typed.
function generate(prompt) {
  const words = new Set(String(prompt).toLowerCase().match(/[a-z]+/g) ?? []);
  const score = (g) => (g.prompt.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => words.has(w)).length;
  const best = [...(recorded.generated ?? [])].sort((a, b) => score(b) - score(a))[0] ?? fail('No recorded generations in this demo.');
  return { name: best.name, definition: clone(best.definition), demoPrompt: best.prompt };
}

export const demoPrompts = (recorded.generated ?? []).map((g) => g.prompt);

export async function demoApi(path, method = 'GET', body) {
  await new Promise((r) => setTimeout(r, method === 'POST' && path === '/generate' ? 1200 : 120));
  let m;
  if (path === '/node-types') return state.nodeTypes;
  if (path === '/workflows' && method === 'GET') return clone(state.workflows);
  if (path === '/workflows' && method === 'POST') {
    const row = { id: uid(), webhook_key: 'demo', created_at: now(), ...body };
    state.workflows.unshift(row); return clone(row);
  }
  if ((m = path.match(/^\/workflows\/([^/]+)$/)) && method === 'PUT') {
    const w = state.workflows.find((x) => x.id === m[1]) ?? fail('workflow not found');
    Object.assign(w, body); return clone(w);
  }
  if ((m = path.match(/^\/workflows\/([^/]+)\/fields$/))) {
    const r = state.runs.find((x) => x.workflow_id === m[1]);
    return { trigger: Object.keys(r?.trigger ?? scripts[m[1]]?.trigger ?? {}) };
  }
  if ((m = path.match(/^\/workflows\/([^/]+)\/run$/))) return { runId: startRun(m[1]) };
  if (path === '/generate') return generate(body?.prompt);
  if (path === '/runs') return state.runs.map(({ steps, queue, trigger, ...r }) => r);
  if ((m = path.match(/^\/runs\/([^/]+)$/))) return { steps: clone(byId(m[1]).steps ?? []).map(({ recorded, ...s }) => s) };
  if ((m = path.match(/^\/runs\/([^/]+)\/replay$/))) fail('Replay works in the full app. This demo only shows recorded runs.');
  if ((m = path.match(/^\/approvals\/([^/]+)$/))) return { ok: decide(m[1], body?.approved === true) };
  if (path === '/stats') return stats();
  fail('Not available in the demo');
}
