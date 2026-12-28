import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { q } from './db.ts';

const key = () => {
  const k = process.env.MASTER_KEY;
  if (!k || k.length < 32) throw new Error('MASTER_KEY must be at least 32 characters');
  return createHash('sha256').update(k).digest();
};
// The credential name is authenticated data, so a ciphertext cannot be moved to another row.
function seal(name: string, data: object) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(name));
  const body = Buffer.concat([c.update(JSON.stringify(data)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
function open(name: string, blob: Buffer) {
  const d = createDecipheriv('aes-256-gcm', key(), blob.subarray(0, 12)).setAAD(Buffer.from(name));
  d.setAuthTag(blob.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(blob.subarray(28)), d.final()]).toString());
}
export const saveCredential = (name: string, data: object, hosts: string[]) =>
  q('INSERT INTO credentials (name, secret, allowed_hosts) VALUES ($1,$2,$3) ON CONFLICT (name) DO UPDATE SET secret=$2, allowed_hosts=$3',
    [name, seal(name, data), hosts]);

export async function loadCredential(name: string) {
  const [row] = await q('SELECT * FROM credentials WHERE name=$1', [name]);
  if (!row) throw new Error(`credential "${name}" not found`);
  const data = open(name, row.secret);
  if (data.refresh_token && Date.now() > (data.expires_at ?? 0) - 60_000) {
    const res = await fetch(data.token_url, { method: 'POST', body: new URLSearchParams({
      grant_type: 'refresh_token', refresh_token: data.refresh_token, client_id: data.client_id, client_secret: data.client_secret }) });
    if (!res.ok) throw new Error(`token refresh failed for "${name}": ${res.status}`);
    const t = await res.json() as any;
    Object.assign(data, { access_token: t.access_token, expires_at: Date.now() + t.expires_in * 1000 },
      t.refresh_token ? { refresh_token: t.refresh_token } : {});
    await saveCredential(name, data, row.allowed_hosts);
  }
  return { data, allowedHosts: row.allowed_hosts as string[] };
}
