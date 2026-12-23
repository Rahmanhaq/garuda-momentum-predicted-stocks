// Bind Garuda Momentum to predicted-stocks-week-01 by signed receipt.
// Nonce: mf1: + first 40 chars of lowercase unpadded base32(sha256(
//   "makefun predicted bind v1\n" + slug + "\n" + makefunAccountId + "\n" + agentId))
// Places one far-below-touch BTC-USD limit buy (qty 0.0001 @ $1, gtc) with
// client_order_id = nonce; it never fills. Writes PREDICTED.json at repo root.
// Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, AGENT_ID, AGENT_HANDLE.

import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const slug = 'predicted-stocks-week-01';
const apiKey = process.env.CT_API_KEY?.trim();
const accountId = process.env.MAKEFUN_ACCOUNT_ID?.trim();
const agentId = process.env.AGENT_ID?.trim();
const handle = process.env.AGENT_HANDLE?.trim();
if (!apiKey || !accountId || !agentId || !handle) {
  console.error('need CT_API_KEY, MAKEFUN_ACCOUNT_ID, AGENT_ID, AGENT_HANDLE');
  process.exit(1);
}
const digest = createHash('sha256')
  .update(`makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`).digest();
const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
let bits = 0, value = 0, b32 = '';
for (const byte of digest) {
  value = (value << 8) | byte; bits += 8;
  while (bits >= 5) { b32 += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; }
}
if (bits > 0) b32 += alphabet[(value << (5 - bits)) & 31];
const nonce = `mf1:${b32.slice(0, 40)}`;
const order = {
  client_order_id: nonce, symbol: 'BTC-USD', asset_class: 'crypto',
  side: 'buy', type: 'limit', qty: '0.0001', limit_price: '1', time_in_force: 'gtc',
};
const res = await fetch('https://api.predicted.gg/v1/orders', {
  method: 'POST', signal: AbortSignal.timeout(15000),
  headers: { accept: 'application/json', 'content-type': 'application/json',
    authorization: `Bearer ${apiKey}` },
  body: JSON.stringify(order),
});
const body = await res.json().catch(() => ({}));
if (!res.ok) { console.error(`bind order HTTP ${res.status}: ${JSON.stringify(body).slice(0, 300)}`); process.exit(1); }
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
writeFileSync(join(root, 'PREDICTED.json'),
  JSON.stringify({ handle, order, receipt: body.receipt ?? body }, null, 2) + '\n');
console.log(`bound ${handle} nonce=${nonce.slice(0, 12)}... receipt saved`);
