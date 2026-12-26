// Conversation state machine. Nothing is written to the TMS before the customer confirms.
// states: open -> confirming -> done | rto | closed | opted_out | handoff
import { createHash, randomUUID } from 'node:crypto';
import { understand, detectLanguage } from './nlu.js';
import { T } from './templates.js';
import { classify } from './llm.js';

const DAY = 86400000;
const IST = 5.5 * 3600000;

export function resolveDate(day, now = Date.now()) {
  const today = new Date(now + IST);
  const offset = day.weekday === undefined ? day.offset : (day.weekday - today.getUTCDay() + 7) % 7;
  const date = new Date(today.getTime() + offset * DAY);
  if (offset < 0 || offset > 3 || date.getUTCDay() === 0) return null;
  return { date: date.toISOString().slice(0, 10), offset };
}

function startLanguage(ndr) {
  if (ndr.customer.preferred_language) return ndr.customer.preferred_language;
  if (['Chennai', 'Coimbatore'].includes(ndr.address.city)) return 'ta';
  if (['Delhi', 'Lucknow', 'Patna', 'Jaipur'].includes(ndr.address.city)) return 'hinglish';
  return 'en';
}

export function addEvent(c, type, detail = '') {
  c.timeline.push({ at: new Date().toISOString(), type, detail });
}

function say(c, text, from = 'agent') {
  c.messages.push({ from, text, at: new Date().toISOString() });
  return text;
}

export function startConversation(ndr, tenant) {
  const c = { id: randomUUID(), tenant, ndr, awb: ndr.awb, lang: startLanguage(ndr), state: 'open', pending: null, draft: {}, misses: 0, reminded: false, messages: [], timeline: [], createdAt: Date.now(), updatedAt: Date.now(), lock: Promise.resolve() };
  addEvent(c, 'ndr_received', ndr.reason_code);
  const t = T[c.lang];
  say(c, t.hello(ndr.brand, ndr.awb) + (t.open[ndr.reason_code] ?? t.open.default));
  addEvent(c, 'contacted', c.lang);
  return c;
}

// Same decision always yields the same key, so a retry after a lost response is deduped by the TMS.
export function idempotencyKey(c, action) {
  return createHash('sha256').update(JSON.stringify([c.ndr.ndr_id, c.awb, action])).digest('hex').slice(0, 32);
}

async function commit(c, tms) {
  const action = c.pending;
  const t = T[c.lang];
  const key = idempotencyKey(c, action);
  try {
    const result = await tms.writeOutcome(c.ndr, action, key);
    addEvent(c, 'tms_write_ok', action.type);
    c.outcome = action;
    c.state = action.type === 'rto' ? 'rto' : 'done';
    c.resolvedAt = Date.now();
    c.pending = null;
    return { reattempt: t.doneSlot, address_update: t.doneAddr, rto: t.doneRto }[action.type] ?? t.donePrepaid(result?.payment_link ?? '');
  } catch (err) {
    addEvent(c, 'tms_write_failed', err.message);
    c.state = 'handoff';
    return t.error;
  }
}

async function addressStep(c, address, tms) {
  const t = T[c.lang];
  const d = c.draft;
  for (const k of ['line1', 'landmark', 'pincode']) if (address[k]) d[k] = address[k];
  c.pending = null;
  c.state = 'open';
  let serviceable;
  try {
    serviceable = !d.pincode || (/^\d{6}$/.test(d.pincode) && await tms.checkPincode(d.pincode));
  } catch (err) {
    addEvent(c, 'pincode_check_failed', err.message);
    c.state = 'handoff';
    return t.error;
  }
  if (!serviceable) {
    addEvent(c, 'pincode_rejected');
    delete d.pincode;
    return t.badPin;
  }
  if (!d.line1) return t.askAddr;
  if (!d.pincode) return t.askPin;
  if (!d.landmark && !d.askedLandmark) { d.askedLandmark = true; return t.askLandmark; }
  c.pending = { type: 'address_update', line1: d.line1, landmark: d.landmark ?? '', pincode: d.pincode };
  c.state = 'confirming';
  return t.confirmAddr(`${d.line1}${d.landmark ? `, ${d.landmark}` : ''}, ${d.pincode}`);
}

function slotStep(c, parsed) {
  const t = T[c.lang];
  if (parsed.day) c.draft.day = parsed.day;
  if (parsed.slot) c.draft.slot = parsed.slot;
  c.pending = null;
  c.state = 'open';
  if (!c.draft.day) return t.askDay;
  const when = resolveDate(c.draft.day);
  if (!when) { delete c.draft.day; return t.badDay; }
  if (!c.draft.slot) return t.askSlot;
  c.pending = { type: 'reattempt', date: when.date, day_offset: when.offset, slot: c.draft.slot };
  c.state = 'confirming';
  return t.confirmSlot(when.date, t.slots[c.draft.slot]);
}

async function decide(c, text, tms) {
  c.lang = detectLanguage(text, c.lang);
  const t = T[c.lang];
  const parsed = understand(text);
  if (parsed.intent === 'unknown') {
    parsed.intent = await classify(text, [c.ndr.customer.name, c.ndr.customer.phone, c.ndr.address.line1]);
  }
  addEvent(c, 'intent', parsed.intent);

  switch (parsed.intent) {
    case 'stop':
      await tms.optOut(c.ndr, idempotencyKey(c, 'opt_out')).catch((e) => { addEvent(c, 'opt_out_write_failed', e.message); c.optOutPending = true; });
      c.state = 'opted_out';
      c.pending = null;
      return t.stopped;
    case 'abuse': c.state = 'closed'; c.pending = null; return t.abuse;
    case 'human': c.state = 'handoff'; return t.human;
    case 'discount': c.pending = null; c.state = 'open'; return t.noPromise;
    case 'off_topic': return t.offTopic;
    case 'prepaid': c.pending = { type: 'prepaid' }; c.state = 'confirming'; return t.confirmPrepaid;
    case 'refuse': c.pending = { type: 'rto' }; c.state = 'confirming'; return t.confirmRto;
    case 'address': return addressStep(c, parsed.address, tms);
    case 'reschedule': return slotStep(c, parsed);
    case 'address_part': return addressStep(c, parsed.address, tms);
    case 'yes': if (c.state === 'confirming') return commit(c, tms); break;
    case 'no': if (c.state === 'confirming') { c.state = 'open'; c.pending = null; c.draft = {}; return t.retry; } break;
  }
  // a bare landmark reply ("Hanuman mandir") after we asked for one
  if (c.draft.askedLandmark && !c.draft.landmark && c.state === 'open') return addressStep(c, { landmark: text.trim() }, tms);
  if (++c.misses >= 3) { c.state = 'handoff'; return t.human; }
  return t.retry;
}

// Messages of one conversation are processed one at a time (no double writes from double taps).
export function handleMessage(c, text, tms) {
  const run = async () => {
    say(c, text, 'customer');
    c.updatedAt = Date.now();
    // opted out, finished or taken over by a human: the agent stays silent
    if (['opted_out', 'done', 'rto', 'closed', 'handoff'].includes(c.state)) {
      if (c.state !== 'opted_out' && understand(text).intent === 'stop') {
        await tms.optOut(c.ndr, idempotencyKey(c, 'opt_out')).catch(() => { c.optOutPending = true; });
        c.state = 'opted_out';
        return [say(c, T[c.lang].stopped)];
      }
      return [];
    }
    return [say(c, await decide(c, text, tms))];
  };
  const result = c.lock.then(run);
  c.lock = result.catch(() => {});
  return result;
}

export function sendReminder(c, now, afterMs) {
  if (c.state !== 'open' && c.state !== 'confirming') return;
  if (now - c.updatedAt < afterMs) return;
  if (c.reminded) { c.state = 'handoff'; addEvent(c, 'no_reply_handoff'); return; }
  c.reminded = true;
  c.updatedAt = now;
  say(c, T[c.lang].remind);
  addEvent(c, 'reminder_sent');
}
