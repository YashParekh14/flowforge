import { z } from 'zod';
import { CronExpressionParser } from 'cron-parser';
import { nodes } from './nodes.ts';

export const Definition = z.object({
  trigger: z.object({ type: z.enum(['manual', 'webhook', 'cron']), cron: z.string().optional() }),
  nodes: z.array(z.object({
    id: z.string().regex(/^[a-zA-Z][\w-]*$/), type: z.string().refine((t) => Object.hasOwn(nodes, t), 'unknown node type'),
    params: z.record(z.string(), z.any()).default({}), credential: z.string().optional(),
    retries: z.number().int().min(0).max(5).default(2), position: z.object({ x: z.number(), y: z.number() }).optional(),
  })).min(1).max(50),
  edges: z.array(z.object({ from: z.string(), to: z.string(), branch: z.string().optional() })).default([]),
}).superRefine((d, ctx) => {
  const bad = (message: string) => ctx.addIssue({ code: 'custom', message });
  const ids = new Set(d.nodes.map((n) => n.id));
  if (ids.size !== d.nodes.length) bad('duplicate node id');
  if (d.edges.some((e) => !ids.has(e.from) || !ids.has(e.to))) bad('edge points to a missing node');
  if (order(d).length !== d.nodes.length) bad('workflow contains a loop');
  if (d.trigger.type === 'cron') try { CronExpressionParser.parse(d.trigger.cron ?? 'x'); } catch { bad('invalid cron expression'); }
});
export type Definition = z.infer<typeof Definition>;

export function order(d: { nodes: { id: string }[]; edges: { from: string; to: string }[] }) {
  const degree = new Map(d.nodes.map((n) => [n.id, 0]));
  for (const e of d.edges) degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  const ready = d.nodes.filter((n) => !degree.get(n.id)).map((n) => n.id);
  for (let i = 0; i < ready.length; i++)
    for (const e of d.edges.filter((e) => e.from === ready[i])) {
      degree.set(e.to, degree.get(e.to)! - 1);
      if (!degree.get(e.to)) ready.push(e.to);
    }
  return ready;
}
