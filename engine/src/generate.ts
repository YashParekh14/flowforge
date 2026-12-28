import { Definition, order } from './definition.ts';
import { nodes } from './nodes.ts';
import { object, structured, type Usage } from './llm.ts';

const str = { type: 'string' };
const schema = object({
  name: str,
  trigger: object({ type: { type: 'string', enum: ['manual', 'webhook', 'cron'] }, cron: str }),
  nodes: { type: 'array', items: object({ id: str, type: { type: 'string', enum: Object.keys(nodes) }, params_json: str, credential: str }) },
  edges: { type: 'array', items: object({ from: str, to: str, branch: str }) },
});
const system = `Turn the request into a workflow graph.
Node types:\n${Object.entries(nodes).map(([k, v]) => `- ${k}: ${v.help}`).join('\n')}
params_json is the params object as a JSON string. Reference data with {{trigger.field}} or {{steps.nodeId.field}}.
branch is "" unless leaving condition, approval or ai.classify. credential is a short name such as "slack", or "".
Put an approval node before any email or message to a customer. Use REPLACE_ME for unknown ids and channels.`;

export async function generate(prompt: string, usage: Usage = { input: 0, output: 0 }) {
  let feedback = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await structured(system, prompt + feedback, schema, usage);
    try {
      const draft = {
        trigger: { type: out.trigger.type, ...(out.trigger.cron ? { cron: out.trigger.cron } : {}) },
        nodes: out.nodes.map((n: any) => ({ id: n.id, type: n.type, params: JSON.parse(n.params_json || '{}'), ...(n.credential ? { credential: n.credential } : {}) })),
        edges: out.edges.map((e: any) => ({ from: e.from, to: e.to, ...(e.branch ? { branch: e.branch } : {}) })),
      };
      const def = Definition.parse(draft);
      // Lay out left to right by depth.
      const depth = new Map<string, number>(), rows = new Map<number, number>();
      for (const id of order(def)) depth.set(id, Math.max(0, ...def.edges.filter((e) => e.to === id).map((e) => depth.get(e.from)! + 1)));
      for (const n of def.nodes) {
        const d = depth.get(n.id)!, row = rows.get(d) ?? 0;
        rows.set(d, row + 1); n.position = { x: d * 240, y: row * 130 };
      }
      return { name: out.name as string, definition: def };
    } catch (e) { feedback = `\n\nYour previous answer was invalid: ${(e as Error).message}. Fix it.`; }
  }
  throw new Error('could not generate a valid workflow');
}
