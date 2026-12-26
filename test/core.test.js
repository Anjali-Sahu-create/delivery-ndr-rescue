import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequester, rateLimiter } from '../src/tms/http.js';
import { startConversation, handleMessage, resolveDate } from '../src/agent.js';
import { createFakeTms, demoNdr } from '../src/tms/fake.js';
import { maskPII } from '../src/privacy.js';

const noWait = async () => {};

test('a lost response is retried with the same idempotency key', async () => {
  const keys = [];
  const fetchFn = async (url, opts) => {
    keys.push(opts.headers['Idempotency-Key']);
    if (keys.length === 1) throw new Error('socket hang up');
    return { ok: true, json: async () => ({}) };
  };
  await createRequester({ baseUrl: '', fetchFn, sleep: noWait, limit: noWait })('POST', '/x', { body: {}, idempotencyKey: 'k1' });
  assert.deepEqual(keys, ['k1', 'k1']);
});

test('client errors are not retried', async () => {
  let n = 0;
  const fetchFn = async () => { n++; return { ok: false, status: 422 }; };
  await assert.rejects(createRequester({ baseUrl: '', fetchFn, sleep: noWait, limit: noWait })('GET', '/x'));
  assert.equal(n, 1);
});

test('rate limiter waits after the budget is used', async () => {
  let slept = 0;
  const limit = rateLimiter(2, 60000, async (ms) => { slept = ms; });
  await limit(); await limit(); await limit();
  assert.ok(slept > 59000);
});

test('double "yes" writes only once', async () => {
  const tms = createFakeTms();
  const c = startConversation(demoNdr(), 't');
  await handleMessage(c, 'I did not have cash, can I pay online?', tms);
  await Promise.all([handleMessage(c, 'yes', tms), handleMessage(c, 'yes', tms)]);
  assert.equal(tms.writes.size, 1);
});

test('after STOP the agent stays silent', async () => {
  const tms = createFakeTms();
  const c = startConversation(demoNdr(), 't');
  assert.equal((await handleMessage(c, 'STOP', tms)).length, 1);
  assert.deepEqual(await handleMessage(c, 'tomorrow evening', tms), []);
});

test('Sunday and more than 3 days ahead are refused', () => {
  const saturday = Date.parse('2026-12-26T06:00:00Z');
  assert.equal(resolveDate({ offset: 1 }, saturday), null);
  assert.equal(resolveDate({ offset: 4 }, saturday), null);
  assert.equal(resolveDate({ offset: 2 }, saturday).date, '2026-12-28');
});

test('phones and addresses are masked', () => {
  const out = maskPII('Call 9167021521. Flat 302, Shanti Apartments, 400021');
  assert.ok(!/9167021521|Shanti|400021|302/.test(out), out);
});
