import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { timingSafeEqual, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { q } from './db.ts';
import { Definition } from './definition.ts';
import { decide, enqueue, nextFire, replay } from './engine.ts';
import { generate } from './generate.ts';
import { model } from './llm.ts';
import { nodes } from './nodes.ts';
import { saveCredential } from './vault.ts';

const digest = (s: string) => createHash('sha256').update(s).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export function buildServer() {
  const admin = process.env.ADMIN_TOKEN;
  if (!admin || admin.length < 16) throw new Error('ADMIN_TOKEN must be at least 16 characters');
  const app = Fastify({ bodyLimit: 1 << 20 });
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/') && !same(String(req.headers.authorization ?? ''), `Bearer ${admin}`)) return reply.code(401).send({ error: 'unauthorised' });
  });
  app.setErrorHandler((e: any, _req, reply) => reply.code(e.name === 'ZodError' ? 400 : e.statusCode ?? 500).send({ error: e.message }));
  const dist = fileURLToPath(new URL('../../web/dist', import.meta.url));
  if (existsSync(dist)) app.register(fastifyStatic, { root: dist });

  app.get('/api/node-types', async () => Object.entries(nodes).map(([type, n]) => ({ type, help: n.help })));
  app.get('/api/workflows', async () => q('SELECT * FROM workflows ORDER BY created_at DESC'));
  app.post('/api/workflows', async (req: any) => save(undefined, req.body));
  app.put('/api/workflows/:id', async (req: any) => save(req.params.id, req.body));
  async function save(id: string | undefined, body: any) {
    const def = Definition.parse(body.definition);
    const next = body.active && def.trigger.type === 'cron' ? nextFire(def.trigger.cron!) : null;
    const values = [String(body.name || 'Untitled'), JSON.stringify(def), !!body.active, next];
    const [row] = id
      ? await q('UPDATE workflows SET name=$1, definition=$2, active=$3, next_fire_at=$4 WHERE id=$5 RETURNING *', [...values, id])
      : await q('INSERT INTO workflows (name, definition, active, next_fire_at) VALUES ($1,$2,$3,$4) RETURNING *', values);
    return row;
  }
  app.post('/api/workflows/:id/run', async (req: any) => ({ runId: await enqueue(req.params.id, req.body ?? {}) }));
  app.post('/api/generate', async (req: any) => generate(String(req.body.prompt).slice(0, 4000)));
  app.put('/api/credentials/:name', async (req: any) => {
    await saveCredential(req.params.name, req.body.data, req.body.allowedHosts ?? []);
    return { ok: true };
  });
  app.get('/api/runs', async () => q(`SELECT r.id, r.status, r.error, r.created_at, r.finished_at, w.name FROM runs r JOIN workflows w ON w.id=r.workflow_id ORDER BY r.created_at DESC LIMIT 100`));
  app.get('/api/runs/:id', async (req: any) => ({ steps: await q('SELECT * FROM steps WHERE run_id=$1 ORDER BY started_at', [req.params.id]) }));
  app.post('/api/runs/:id/replay', async (req: any) => ({ ok: await replay(req.params.id) }));
  app.post('/api/approvals/:token', async (req: any) => ({ ok: await decide(req.params.token, req.body.approved === true) }));
  app.get('/api/workflows/:id/fields', async (req: any) => {
    const [run] = await q('SELECT trigger FROM runs WHERE workflow_id=$1 ORDER BY created_at DESC LIMIT 1', [req.params.id]);
    return { trigger: Object.keys(run?.trigger ?? {}) };
  });
  app.get('/api/stats', async () => {
    const rows = await q(`SELECT w.name, count(DISTINCT r.id)::int runs,
      count(DISTINCT r.id) FILTER (WHERE r.status='failed')::int failed,
      coalesce(sum(s.input_tokens),0)::int input_tokens, coalesce(sum(s.output_tokens),0)::int output_tokens
      FROM workflows w JOIN runs r ON r.workflow_id=w.id LEFT JOIN steps s ON s.run_id=r.id GROUP BY w.id, w.name ORDER BY runs DESC`);
    // USD per million tokens. Built-in prices apply to the default model only; set both variables for any other.
    const list = model() === 'claude-sonnet-5-6' ? [2, 10] : [NaN, NaN];
    const input = Number(process.env.PRICE_INPUT_PER_MTOK || list[0]), output = Number(process.env.PRICE_OUTPUT_PER_MTOK || list[1]);
    return rows.map((r) => ({ ...r, cost_usd: Number.isFinite(input + output) ? (r.input_tokens * input + r.output_tokens * output) / 1e6 : null }));
  });
  // Public: the long random key in the URL is the secret.
  app.post('/hooks/:key', async (req: any, reply) => {
    const [w] = await q(`SELECT id FROM workflows WHERE webhook_key=$1 AND active AND definition->'trigger'->>'type'='webhook'`, [req.params.key]);
    if (!w) return reply.code(404).send({ error: 'not found' });
    const dedupe = req.headers['idempotency-key'];
    const runId = await enqueue(w.id, req.body ?? {}, dedupe ? String(dedupe) : null);
    return reply.code(202).send({ runId: runId ?? null, duplicate: !runId });
  });
  return app;
}
