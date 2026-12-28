import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

const sent: { url: string; body: any }[] = [];
let flaky = 0;
const mock = createServer((req, res) => {
  let raw = ''; req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const body = raw && raw.startsWith('{') ? JSON.parse(raw) : raw;
    sent.push({ url: req.url!, body });
    const reply = (j: object, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    const say = (text: string) => reply({ stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 } });
    if (req.url === '/v1/messages') {
      const s = String(body.system);
      if (s.startsWith('Turn the request')) return say(JSON.stringify({ name: 'Generated', trigger: { type: 'webhook', cron: '' },
        nodes: [{ id: 'a', type: 'slack.message', params_json: '{"channel":"C","text":"hi"}', credential: 'slack' }], edges: [] }));
      if (s.startsWith('Classify')) return say('{"label":"hot","confidence":0.9,"reason":"budget"}');
      return say('Hi, thanks for getting in touch.');
    }
    if (req.url === '/flaky') return ++flaky < 3 ? reply({}, 500) : reply({ fine: true });
    if (req.url === '/down') return reply({}, 500);
    reply({ ok: true, ts: '1' });
  });
});
let db: typeof import('../src/db.ts'), engine: typeof import('../src/engine.ts'), app: any, url = '';
const auth = { authorization: 'Bearer test-admin-token-123', 'content-type': 'application/json' };
const api = async (method: string, path: string, body?: object) =>
  (await app.inject({ method, url: path, headers: auth, payload: body })).json();
const drain = async () => { while (await engine.tick()); };
const create = async (definition: object, name = 't') => api('POST', '/api/workflows', { name, definition, active: true });
const runOf = async (id: string) => (await db.q('SELECT * FROM runs WHERE id=$1', [id]))[0];

before(async () => {
  await new Promise<void>((r) => mock.listen(0, r));
  url = `http://127.0.0.1:${(mock.address() as any).port}`;
  assert.ok(process.env.TEST_DATABASE_URL, 'set TEST_DATABASE_URL to a throwaway database: tests wipe it');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  Object.assign(process.env, { ADMIN_TOKEN: 'test-admin-token-123', MASTER_KEY: 'k'.repeat(32), ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: url, SLACK_BASE_URL: url });
  db = await import('../src/db.ts'); engine = await import('../src/engine.ts');
  await db.migrate(); await db.q('TRUNCATE workflows, credentials CASCADE');
  app = (await import('../src/server.ts')).buildServer();
  await api('PUT', '/api/credentials/slack', { data: { token: 'xoxb-test' }, allowedHosts: [new URL(url).host] });
});
after(async () => { mock.close(); await db.pool.end(); await app.close(); });

test('webhook lead: classify, branch, approve, send, dedupe', async () => {
  const w = await create({ trigger: { type: 'webhook' }, nodes: [
    { id: 'score', type: 'ai.classify', params: { input: '{{trigger.message}}', labels: ['hot', 'cold'] } },
    { id: 'draft', type: 'ai.draft', params: { input: '{{trigger.message}}', instructions: 'Reply.' } },
    { id: 'ok', type: 'approval', params: { message: '{{steps.draft.text}}' } },
    { id: 'send', type: 'slack.message', credential: 'slack', params: { channel: 'C1', text: '{{steps.draft.text}}' } },
    { id: 'cold', type: 'slack.message', credential: 'slack', params: { channel: 'C1', text: 'cold' } },
  ], edges: [{ from: 'score', to: 'draft', branch: 'hot' }, { from: 'draft', to: 'ok' }, { from: 'ok', to: 'send', branch: 'approved' }, { from: 'score', to: 'cold', branch: 'cold' }] });
  const hook = () => app.inject({ method: 'POST', url: `/hooks/${w.webhook_key}`, headers: { 'idempotency-key': 'a1' }, payload: { message: 'budget 10k' } }).then((r: any) => r.json());
  const { runId } = await hook();
  assert.equal((await hook()).duplicate, true);
  await drain();
  assert.equal((await runOf(runId)).status, 'waiting');
  const before = sent.filter((s) => s.url === '/api/chat.postMessage').length;
  assert.equal(before, 0);
  const step = (await api('GET', `/api/runs/${runId}`)).steps.find((s: any) => s.node_id === 'ok');
  assert.equal((await api('POST', `/api/approvals/${step.approval_token}`, { approved: true })).ok, true);
  await drain();
  assert.equal((await runOf(runId)).status, 'succeeded');
  assert.equal(sent.filter((s) => s.url === '/api/chat.postMessage').length, 1);
  assert.equal(sent.filter((s) => s.url === '/v1/messages').length, 2, 'finished AI steps are not re-run');
});
test('retries, failure, and replay from the failed step', async () => {
  const w = await create({ trigger: { type: 'manual' }, nodes: [
    { id: 'a', type: 'http', params: { url: `${url}/flaky` } }, { id: 'b', type: 'http', retries: 0, params: { url: `${url}/down` } },
  ], edges: [{ from: 'a', to: 'b' }] });
  const { runId } = await api('POST', `/api/workflows/${w.id}/run`, {});
  await drain();
  assert.equal(flaky, 3);
  assert.equal((await runOf(runId)).status, 'failed');
  await api('POST', `/api/runs/${runId}/replay`, {}); await drain();
  assert.equal(flaky, 3, 'succeeded step not repeated');
});
test('wait resumes later', async () => {
  const w = await create({ trigger: { type: 'manual' }, nodes: [{ id: 'w', type: 'wait', params: { seconds: 1 } },
    { id: 'c', type: 'code', params: { code: 'return { n: input.trigger.n * 2 }' } }], edges: [{ from: 'w', to: 'c' }] });
  const { runId } = await api('POST', `/api/workflows/${w.id}/run`, { n: 21 });
  await drain();
  assert.equal((await runOf(runId)).status, 'waiting');
  await new Promise((r) => setTimeout(r, 1100)); await drain();
  assert.equal((await db.q(`SELECT output FROM steps WHERE run_id=$1 AND node_id='c'`, [runId]))[0].output.n, 42);
});
test('cron fires once per slot', async () => {
  const w = await create({ trigger: { type: 'cron', cron: '0 9 * * *' }, nodes: [{ id: 'c', type: 'code', params: { code: 'return 1' } }] });
  await db.q(`UPDATE workflows SET next_fire_at=now() WHERE id=$1`, [w.id]);
  await engine.fireCron(); await engine.fireCron();
  assert.equal((await db.q('SELECT 1 FROM runs WHERE workflow_id=$1', [w.id])).length, 1);
  await drain();
});
test('sandbox, credential hosts, auth and graph validation', async () => {
  const { sandbox } = await import('../src/sandbox.ts');
  assert.equal(await sandbox('return typeof process + typeof require + typeof fetch', {}), 'undefinedundefinedundefined');
  await assert.rejects(sandbox('while(true){}', {}));
  const w = await create({ trigger: { type: 'manual' }, nodes: [{ id: 'x', type: 'http', retries: 0, credential: 'slack', params: { url: 'https://attacker.invalid/' } }] });
  const { runId } = await api('POST', `/api/workflows/${w.id}/run`, {}); await drain();
  assert.match((await runOf(runId)).error, /not allowed/);
  assert.equal((await app.inject({ method: 'GET', url: '/api/workflows' })).statusCode, 401);
  const loop = await app.inject({ method: 'POST', url: '/api/workflows', headers: auth, payload: { definition: { trigger: { type: 'manual' },
    nodes: [{ id: 'a', type: 'code' }, { id: 'b', type: 'code' }], edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }] } } });
  assert.equal(loop.statusCode, 400);
});
test('prompt to workflow and stats', async () => {
  const g = await api('POST', '/api/generate', { prompt: 'say hi in slack' });
  assert.equal(g.definition.nodes[0].type, 'slack.message');
  assert.ok((await api('GET', '/api/stats')).some((s: any) => s.input_tokens > 0));
});
