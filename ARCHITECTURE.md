# Architecture

## Flow

    Dellivery TMS  --poll / lookup-->  server.js  -->  agent.js  <-->  customer web chat
          ^                                              |
          +------- confirmed write (Idempotency-Key) ----+
                                                         |
                                              timeline --> ops console

## Parts

| File | Responsibility |
|---|---|
| `src/server.js` | HTTP API, eval hooks, ops API, NDR polling, reminders, JSON persistence |
| `src/agent.js` | Conversation state machine, confirmation, TMS writes |
| `src/nlu.js` | Rule-based intent, date, slot, address and language detection |
| `src/templates.js` | All customer-facing text in en, Hinglish, hi, ta |
| `src/llm.js` | Optional classifier, used only when rules return `unknown` |
| `src/privacy.js` | PII masking for logs and LLM input |
| `src/tms/client.js` | Dellivery endpoints |
| `src/tms/http.js` | Rate limit, retry with backoff, `Retry-After`, `Idempotency-Key` |
| `src/tms/fake.js` | In-memory TMS for DEMO shipments, tests and eval |

## Conversation states

`open` -> `confirming` -> `done` or `rto`. Exits: `closed` (abuse), `opted_out` (STOP), `handoff` (human, repeated misses, write failure, no reply after one reminder).

## Decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| Rules before LLM | Free, fast, testable, no PII sent out | Weaker on unseen phrasing |
| Templates, no generated replies | Cannot promise refunds or discounts | Less natural |
| Confirm before write | A wrong guess never reaches the courier | One extra message |
| Key = hash(NDR, AWB, decision) | A lost response can be retried safely | Relies on TMS dedupe |
| JSON file storage, no dependencies | Simple to run and explain | Lost on redeploy; single instance only |

## Verification status

- 7 unit tests and the 300 sample conversations (`npm test`, `npm run eval`). Rules were tuned on those samples.
- Not yet verified against the live TMS sandbox: key creation returned HTTP 500 on 26 Dec. Response field names in `client.js` are assumptions.

## Next

Verify against the live sandbox, database storage, per-brand config, queue for high NDR volume.
