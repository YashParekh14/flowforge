// Tiny helpers for generating n8n workflow JSON deterministically.
import { createHash } from 'node:crypto';

export class Flow {
  constructor(name, settings = {}) {
    this.name = name;
    this.nodes = [];
    this.connections = {};
    this.settings = { executionOrder: 'v1', saveManualExecutions: true, ...settings };
  }

  /** Add a node. `pos` is [x, y]. Returns the node name for chaining. */
  add(name, type, typeVersion, pos, parameters = {}, extra = {}) {
    if (this.nodes.some((n) => n.name === name)) throw new Error(`Duplicate node name: ${name}`);
    const id = createHash('sha1').update(`${this.name}:${name}`).digest('hex').slice(0, 8) +
      '-0000-4000-8000-000000000000';
    this.nodes.push({ parameters, id, name, type, typeVersion, position: pos, ...extra });
    return name;
  }

  /** Connect `from` output `outIdx` to `to` input 0. */
  link(from, to, outIdx = 0) {
    const c = (this.connections[from] ??= { main: [] });
    while (c.main.length <= outIdx) c.main.push([]);
    c.main[outIdx].push({ node: to, type: 'main', index: 0 });
    return this;
  }

  chain(...names) {
    for (let i = 0; i < names.length - 1; i++) this.link(names[i], names[i + 1]);
    return this;
  }

  /** Sanity-check graph integrity before writing. */
  validate() {
    const names = new Set(this.nodes.map((n) => n.name));
    for (const [from, c] of Object.entries(this.connections)) {
      if (!names.has(from)) throw new Error(`Connection from unknown node: ${from}`);
      for (const outs of c.main) for (const t of outs) {
        if (!names.has(t.node)) throw new Error(`Connection ${from} -> unknown node: ${t.node}`);
      }
    }
    return this;
  }

  toJSON() {
    return {
      name: this.name,
      nodes: this.nodes,
      pinData: {},
      connections: this.connections,
      active: false,
      settings: this.settings,
      versionId: createHash('sha1').update(JSON.stringify(this.nodes)).digest('hex').slice(0, 36),
      meta: { templateCredsSetupCompleted: false },
      tags: [],
    };
  }
}

export const note = (flow, name, content, pos, width = 360, height = 200, color = 4) =>
  flow.add(name, 'n8n-nodes-base.stickyNote', 1, pos, { content, width, height, color });
