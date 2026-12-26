import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { startConversation, handleMessage, sendReminder, addEvent } from './agent.js';
import { createFakeTms, demoNdr } from './tms/fake.js';
import { createTms } from './tms/client.js';
import { usage } from './llm.js';
import { log } from './privacy.js';

const { PORT = 3000, OPS_TOKEN = 'dev', EVAL_HOOKS, REMINDER_MINUTES = 30, TMS_MODE = 'fake', TMS_API_KEY, POLL_LIMIT = 20 } = process.env;

const conversations = new Map();
const demo = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'COD_NOT_READY', 'CUSTOMER_REFUSED'].map((reason_code, i) => demoNdr({ reason_code, awb: `DEMO${i + 1}`, ndr_id: `NDRDEMO${i + 1}` }));
const fake = createFakeTms(demo);
const clients = new Map(); // one client (and one rate limiter) per TMS key
// DEMO shipments always use the in-memory TMS, so the public demo works next to the real one.
const DEMO_KEY = 'demo';
const tmsFor = (key) => {
  if (TMS_MODE === 'fake' || key === DEMO_KEY) return fake;
  if (!key) throw new Error('no TMS key: set TMS_API_KEY or send tms_api_key');
  if (!clients.has(key)) clients.set(key, createTms(key));
  return clients.get(key);
};
const optedOutPhones = new Set();
const optKey = (tenant, ndr) => createHash('sha256').update(`${tenant}:${ndr.customer.phone}`).digest('hex');
const STATE_FILE = process.env.STATE_FILE ?? 'data/state.json'; // holds PII: gitignored
try {
  const saved = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
  saved.optedOut.forEach((p) => optedOutPhones.add(p));
  saved.conversations.forEach((c) => conversations.set(c.id, { ...c, lock: Promise.resolve() }));
} catch { /* first run */ }
function save() {
  const data = { optedOut: [...optedOutPhones], conversations: [...conversations.values()].map(({ lock, ...c }) => c) };
  writeFileSync(`${STATE_FILE}.tmp`, JSON.stringify(data));
  renameSync(`${STATE_FILE}.tmp`, STATE_FILE);
}

function open(ndr, key) {
  if (!ndr || optedOutPhones.has(optKey(key, ndr))) return null;
  const existing = [...conversations.values()].find((c) => c.awb === ndr.awb);
  if (existing) return existing;
  const c = startConversation(ndr, key);
  conversations.set(c.id, c);
  save();
  log('conversation_started', { id: c.id });
  return c;
}
async function start(awb, key = TMS_API_KEY) {
  if (/^DEMO\d$/.test(awb)) key = DEMO_KEY;
  return open(await tmsFor(key).getNdr(awb), key);
}

async function reply(conv, text) {
  const replies = await handleMessage(conv, text, tmsFor(conv.tenant));
  if (conv.state === 'opted_out') optedOutPhones.add(optKey(conv.tenant, conv.ndr));
  save();
  return replies;
}

// Polling (the TMS webhook drops events). Newest open NDRs, capped by POLL_LIMIT.
async function poll() {
  try {
    for (const ndr of await tmsFor(TMS_API_KEY).listOpenNdrs(Number(POLL_LIMIT))) open(ndr, TMS_API_KEY);
  } catch (err) {
    log('poll_failed', { message: err.message });
  }
}

const view = (c) => ({ id: c.id, awb: c.awb, brand: c.ndr.brand, reason: c.ndr.reason_code, state: c.state, lang: c.lang, outcome: c.outcome?.type, createdAt: c.createdAt });

function metrics() {
  const all = [...conversations.values()];
  const rescued = all.filter((c) => c.state === 'done');
  const resolved = all.filter((c) => c.resolvedAt);
  const times = resolved.map((c) => (c.resolvedAt - c.createdAt) / 60000).sort((a, b) => a - b);
  return { contacted: all.length, resolved: resolved.length, rescuedPct: all.length ? Math.round((100 * rescued.length) / all.length) : 0, medianResolveMin: times.length ? Math.round(times[Math.floor(times.length / 2)]) : null, llmCalls: usage.calls, llmTokens: usage.tokens };
}

const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
async function readBody(req) {
  let raw = '';
  for await (const chunk of req) { raw += chunk; if (raw.length > 10000) throw new Error('too large'); }
  return raw ? JSON.parse(raw) : {};
}

const server = createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://x');
    const [, a, b, c, d] = pathname.split('/');
    if (req.method === 'GET' && (pathname === '/' || pathname === '/console')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(await readFile(new URL(`../public/${pathname === '/' ? 'chat' : 'console'}.html`, import.meta.url)));
    }
    if (a !== 'api') return json(res, 404, { error: 'not found' });
    const body = req.method === 'POST' ? await readBody(req) : {};

    if (b === 'eval' && c === 'conversations') {
      if (EVAL_HOOKS !== '1') return json(res, 404, { error: 'disabled' });
      if (!d) {
        const conv = await start(body.awb, body.tms_api_key);
        return conv ? json(res, 200, { conversation_id: conv.id, messages: conv.messages.map(({ text }) => ({ text })) }) : json(res, 404, { error: 'no NDR for awb, or customer opted out' });
      }
    }
    if (b === 'chat' || b === 'eval') {
      if (b === 'chat' && !c) { const conv = await start(body.awb); return conv ? json(res, 200, { id: conv.id, messages: conv.messages }) : json(res, 404, { error: 'unknown awb' }); }
      const conv = conversations.get(b === 'eval' ? d : c);
      if (!conv) return json(res, 404, { error: 'unknown conversation' });
      if (req.method === 'GET') return json(res, 200, { id: conv.id, messages: conv.messages });
      if (typeof body.text !== 'string' || !body.text.trim()) return json(res, 400, { error: 'text required' });
      const replies = await reply(conv, body.text);
      return json(res, 200, { messages: replies.map((text) => ({ text })) });
    }
    if (b === 'ops') {
      if (req.headers['x-ops-token'] !== OPS_TOKEN) return json(res, 401, { error: 'bad token' });
      if (!c) return json(res, 200, { metrics: metrics(), conversations: [...conversations.values()].map(view) });
      const conv = conversations.get(c);
      if (!conv) return json(res, 404, { error: 'unknown conversation' });
      if (req.method === 'POST' && d === 'takeover') { conv.state = 'handoff'; addEvent(conv, 'human_takeover'); }
      if (req.method === 'POST' && d === 'reply') {
        if (conv.state === 'opted_out') return json(res, 409, { error: 'customer opted out' });
        conv.state = 'handoff';
        conv.messages.push({ from: 'ops', text: String(body.text), at: new Date().toISOString() });
        addEvent(conv, 'ops_reply');
      }
      return json(res, 200, { ...view(conv), messages: conv.messages, timeline: conv.timeline });
    }
    return json(res, 404, { error: 'not found' });
  } catch (err) {
    log('request_error', { message: err.message });
    return json(res, 500, { error: 'server error' });
  }
});

setInterval(() => { conversations.forEach((c) => sendReminder(c, Date.now(), REMINDER_MINUTES * 60000)); save(); }, 15000).unref();
server.listen(PORT, () => log('listening', { port: String(PORT) }));
if (TMS_MODE !== 'fake' && TMS_API_KEY) { poll(); setInterval(poll, 60000).unref(); }
