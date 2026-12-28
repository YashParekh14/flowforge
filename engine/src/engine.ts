import { randomUUID } from 'node:crypto';
import { CronExpressionParser } from 'cron-parser';
import { pool, q } from './db.ts';
import { order, type Definition } from './definition.ts';
import { nodes } from './nodes.ts';
import { render } from './template.ts';

const WORKER = randomUUID();
const LEASE = '5 minutes';

export async function enqueue(workflowId: string, trigger: unknown, dedupeKey: string | null = null) {
  const [run] = await q(`INSERT INTO runs (workflow_id, definition, trigger, dedupe_key)
    SELECT id, definition, $2::jsonb, $3 FROM workflows WHERE id=$1
    ON CONFLICT (workflow_id, dedupe_key) DO NOTHING RETURNING id`, [workflowId, JSON.stringify(trigger), dedupeKey]);
  return run?.id as string | undefined;
}
async function claim() {
  const [run] = await q(`UPDATE runs SET status='running', lease_owner=$1, lease_until=now()+interval '${LEASE}', attempts=attempts+1
    WHERE id = (SELECT id FROM runs WHERE status='queued' OR (status='waiting' AND wake_at<=now()) OR (status='running' AND lease_until<now())
                ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`, [WORKER]);
  return run;
}
const finish = (id: string, status: string, error: string | null = null, wake: Date | null = null) =>
  q(`UPDATE runs SET status=$2, error=$3, wake_at=$4, lease_until=NULL,
     finished_at = CASE WHEN $2 IN ('succeeded','failed') THEN now() END WHERE id=$1 AND lease_owner=$5`, [id, status, error, wake, WORKER]);

// Replay: finished steps are read back from the database and never run twice.
async function execute(run: any) {
  const def: Definition = run.definition;
  const saved = new Map((await q('SELECT * FROM steps WHERE run_id=$1', [run.id])).map((s) => [s.node_id, s]));
  const scope: any = { trigger: run.trigger, steps: {} };
  const branches = new Map<string, string | undefined>(); // only nodes that completed
  let waiting = false, wake: Date | null = null;

  for (const id of order(def)) {
    const node = def.nodes.find((n) => n.id === id)!;
    const incoming = def.edges.filter((e) => e.to === id);
    const taken = incoming.some((e) => branches.has(e.from) && (!e.branch || e.branch === branches.get(e.from)));
    let step = saved.get(id);
    const done = (output: any) => { scope.steps[id] = output; branches.set(id, output?.branch); };
    if (step?.status === 'succeeded') { done(step.output); continue; }
    if (incoming.length && !taken) {
      // Skip only once every parent is settled; a paused parent may still take this path.
      if (!waiting) await q(`INSERT INTO steps (run_id,node_id,status,finished_at) VALUES ($1,$2,'skipped',now()) ON CONFLICT DO NOTHING`, [run.id, id]);
      continue;
    }
    // A node with a paused parent waits, even if another parent already finished.
    if (waiting && incoming.some((e) => !branches.has(e.from) && saved.get(e.from)?.status !== 'skipped')) continue;
    await q(`UPDATE runs SET lease_until=now()+interval '${LEASE}' WHERE id=$1 AND lease_owner=$2`, [run.id, WORKER]);

    const params = render(node.params, scope);
    if (node.type === 'wait' || node.type === 'approval') {
      if (!step) {
        const until = node.type === 'wait' ? new Date(Date.now() + Number(params.seconds) * 1000) : null;
        await q(`INSERT INTO steps (run_id,node_id,status,input,wake_at,approval_token) VALUES ($1,$2,'waiting',$3,$4,$5)`,
          [run.id, id, JSON.stringify(params), until, node.type === 'approval' ? randomUUID() : null]);
        step = { status: 'waiting', wake_at: until };
      }
      if (node.type === 'wait' && step.wake_at <= new Date()) {
        await q(`UPDATE steps SET status='succeeded', output='{}', finished_at=now() WHERE run_id=$1 AND node_id=$2`, [run.id, id]);
        done({});
      } else {
        waiting = true;
        saved.set(id, step);
        if (step.wake_at && (!wake || step.wake_at < wake)) wake = step.wake_at;
      }
      continue;
    }

    const usage = { input: 0, output: 0 };
    let output: any, error: string | null = null, attempts = 0;
    for (; attempts <= node.retries;) {
      try {
        output = await nodes[node.type].run({ params, credential: node.credential, scope, usage, idempotencyKey: `${run.id}:${id}` });
        error = null; attempts++; break;
      } catch (e) {
        error = (e as Error).message; attempts++;
        if (attempts <= node.retries) await new Promise((r) => setTimeout(r, 250 * 2 ** attempts));
      }
    }
    await q(`INSERT INTO steps (run_id,node_id,status,input,output,error,attempts,input_tokens,output_tokens,finished_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()) ON CONFLICT (run_id,node_id) DO UPDATE SET
      status=$3, input=$4, output=$5, error=$6, attempts=steps.attempts+$7, input_tokens=steps.input_tokens+$8, output_tokens=steps.output_tokens+$9, finished_at=now()`,
      [run.id, id, error ? 'failed' : 'succeeded', JSON.stringify(params), error ? null : JSON.stringify(output ?? null), error, attempts, usage.input, usage.output]);
    if (error) return finish(run.id, 'failed', `${id}: ${error}`);
    done(output);
  }
  return finish(run.id, waiting ? 'waiting' : 'succeeded', null, wake);
}

export async function tick() {
  const run = await claim();
  if (!run) return false;
  try { await execute(run); } catch (e) { await finish(run.id, 'failed', (e as Error).message); }
  return true;
}
export async function decide(token: string, approved: boolean) {
  const [step] = await q(`UPDATE steps SET status='succeeded', output=$2, finished_at=now() WHERE approval_token=$1 AND status='waiting' RETURNING run_id`,
    [token, JSON.stringify({ approved, branch: approved ? 'approved' : 'rejected' })]);
  if (step) await q(`UPDATE runs SET status='queued' WHERE id=$1 AND status IN ('waiting','running')`, [step.run_id]);
  return !!step;
}
export async function replay(runId: string) {
  const rows = await q(`UPDATE runs SET status='queued', error=NULL, finished_at=NULL WHERE id=$1 AND status='failed' RETURNING id`, [runId]);
  if (rows.length) await q(`DELETE FROM steps WHERE run_id=$1 AND status<>'succeeded'`, [runId]);
  return !!rows.length;
}
export const nextFire = (cron: string) => CronExpressionParser.parse(cron, { tz: process.env.TZ ?? 'Europe/London' }).next().toDate();

export async function fireCron() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT * FROM workflows WHERE active AND next_fire_at<=now() FOR UPDATE SKIP LOCKED`);
    for (const w of rows) {
      await client.query(`INSERT INTO runs (workflow_id,definition,trigger,dedupe_key) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [w.id, w.definition, { firedAt: w.next_fire_at }, `cron:${w.next_fire_at.toISOString()}`]);
      await client.query(`UPDATE workflows SET next_fire_at=$2 WHERE id=$1`, [w.id, nextFire(w.definition.trigger.cron)]);
    }
    await client.query('COMMIT');
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
}
export function startWorker() {
  let stopped = false;
  (async () => {
    while (!stopped) {
      try { await fireCron(); if (await tick()) continue; } catch (e) { console.error('worker:', (e as Error).message); }
      await new Promise((r) => setTimeout(r, 500));
    }
  })();
  return () => { stopped = true; };
}
