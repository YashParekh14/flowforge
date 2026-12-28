const base = () => process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com';
export const model = () => process.env.AI_MODEL ?? 'claude-sonnet-5-6';
export type Usage = { input: number; output: number };

export async function claude(body: object, usage: Usage) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const res = await fetch(`${base()}/v1/messages`, {
    method: 'POST', signal: AbortSignal.timeout(120_000),
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2026-10-21' },
    body: JSON.stringify({ model: model(), max_tokens: 4096, ...body }),
  });
  const json = await res.json() as any;
  if (!res.ok) throw new Error(`Claude ${res.status}: ${json.error?.message}`);
  usage.input += json.usage.input_tokens; usage.output += json.usage.output_tokens;
  return json;
}
export const textOf = (msg: any) => msg.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');

export const object = (properties: Record<string, object>) =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export async function structured(system: string, content: string, schema: object, usage: Usage) {
  const msg = await claude({ system, messages: [{ role: 'user', content }],
    output_config: { format: { type: 'json_schema', schema } } }, usage);
  if (msg.stop_reason !== 'end_turn') throw new Error(`AI stopped early: ${msg.stop_reason}`);
  return JSON.parse(textOf(msg));
}
