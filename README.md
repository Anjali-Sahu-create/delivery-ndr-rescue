# Dellivery NDR Rescue

AI agent that resolves failed COD deliveries over a WhatsApp-style chat (English, Hinglish, Hindi, Tamil).

**Live demo:** https://delivery-ndr-rescue-zwd5.onrender.com (free host: first load can take a minute)

Design details: [ARCHITECTURE.md](ARCHITECTURE.md). Discovery note: [docs/discovery.md](docs/discovery.md).

## Run

    cp .env.example .env        # fill values
    node --env-file=.env src/server.js
    npm test && npm run eval

- `/` customer chat (demo AWBs DEMO1-4 work in any mode)
- `/console` ops console (`OPS_TOKEN`)
- `/api/eval/conversations` test hooks (`EVAL_HOOKS=1`)

## Flow

TMS (polling) -> agent state machine -> web chat -> TMS write-back -> ops console

| File | Job |
|---|---|
| `src/nlu.js` | message -> intent, date, slot, address, language |
| `src/agent.js` | states, confirmation, idempotency key, reminder |
| `src/templates.js` | every customer-facing sentence |
| `src/llm.js` | optional classifier for unknown messages only |
| `src/privacy.js` | PII masking for logs and LLM |
| `src/tms/http.js` | rate limit, retries, backoff, Idempotency-Key |
| `src/tms/client.js` | Dellivery endpoints |
| `src/server.js` | HTTP API, polling, persistence |

## Design choices

- Nothing is written to the TMS until the customer confirms.
- Replies are fixed templates, so the agent cannot promise refunds or discounts.
- Idempotency key = hash(NDR, AWB, decision): a retry never double-books.

## Known limits

- State is a JSON file; a host with ephemeral disk loses it on redeploy. Use a database for production.
- Rules were tuned on the 300 samples, so the eval score is optimistic for unseen messages.
- Addresses written without commas or street words may need a second prompt.
