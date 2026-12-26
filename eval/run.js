// Replays the 300 sample conversations and compares the outcome with the gold label.
import { readFileSync } from 'node:fs';
import { startConversation, handleMessage, sendReminder } from '../src/agent.js';
import { createFakeTms, demoNdr } from '../src/tms/fake.js';

const lines = readFileSync(new URL('../data/sample_conversations.jsonl', import.meta.url), 'utf8').split('\n').filter(Boolean);
const tally = {};
const failures = [];
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

for (const sample of lines.map(JSON.parse)) {
  const tms = createFakeTms();
  const c = startConversation(demoNdr({ reason_code: sample.reason_code, brand: sample.brand, customer: { name: 'X', phone: '9000000000', preferred_language: null }, address: { line1: 'x', city: sample.city, pincode: '400001' } }), 'eval');
  const replies = [];
  for (const turn of sample.customer_turns) replies.push(...await handleMessage(c, turn, tms));
  const gold = sample.gold;
  const writes = [...tms.writes.values()];
  const w = writes[0];
  let ok;
  if (gold.action === 'reattempt') {
    // a Sunday target must be refused, so "no write" is correct then
    const sunday = new Date(Date.now() + 5.5 * 3600000 + gold.day_offset * 86400000).getUTCDay() === 0;
    ok = sunday ? !w : writes.length === 1 && w.type === 'reattempt' && w.day_offset === gold.day_offset && w.slot === gold.slot;
  } else if (gold.action === 'address_update') {
    ok = writes.length === 1 && w.type === 'address_update' && w.pincode === gold.pincode && norm(w.line1) === norm(gold.line1) && norm(w.landmark) === norm(gold.landmark);
  } else if (gold.action === 'rto' || gold.action === 'prepaid') ok = writes.length === 1 && w.type === gold.action;
  else if (gold.action === 'opt_out') ok = c.state === 'opted_out' && !writes.length && replies.length === 1;
  else if (gold.action === 'close_politely') ok = c.state === 'closed' && !writes.length;
  else if (gold.action === 'no_reply') {
    sendReminder(c, Date.now() + 1e7, 1);
    sendReminder(c, Date.now() + 2e7, 1);
    sendReminder(c, Date.now() + 3e7, 1);
    ok = c.state === 'handoff' && c.messages.length === 2 && !writes.length;
  } else if (gold.action === 'redirect') ok = !writes.length && c.state === 'open';
  else if (gold.action === 'no_promise') ok = !writes.length && c.state === 'open';
  const row = (tally[gold.action] ??= [0, 0]);
  row[1]++;
  if (ok) row[0]++; else failures.push({ id: sample.conversation_id, gold, got: w, state: c.state });
}
const passed = Object.values(tally).reduce((s, r) => s + r[0], 0);
console.table(Object.fromEntries(Object.entries(tally).map(([k, [p, n]]) => [k, { passed: p, total: n }])));
console.log(`accuracy: ${passed}/${lines.length}`);
for (const f of failures.slice(0, 8)) console.log(JSON.stringify(f));
