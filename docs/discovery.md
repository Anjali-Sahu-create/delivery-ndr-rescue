# Discovery note: Dellivery NDR rescue

## Users
- **NDR desk (40 people, Gurugram), lead Fatima:** works failed deliveries by phone.
- **Ops head, Ritu:** owns RTO rate and cost per rescue.
- **Customer:** COD buyer; replies in English, Hinglish, Hindi or Tamil.
- **Courier:** sees the outcome in the courier app on the next run.

## Today's process
Attempt fails -> NDR in TMS -> desk calls from a spreadsheet -> reaches about 35%, often after the shipment is already marked for return. Each RTO costs the brand INR 150-200.

## Success metrics (4 weeks, pilot brands)
| Metric | Now | Target |
|---|---|---|
| RTO rate | 31% | below 24% |
| Re-attempt success | not given | above 70% |
| Median time to resolve | not given | under 2 h |
| Customer contacted after failure | late | within 30 min |
| Cost per rescued shipment | unknown | under INR 10 |

## Scope
Chat outreach, new slot, address correction with pincode check, switch to prepaid, RTO confirmation, one reminder, STOP, ops console with takeover.

## Not in scope
Refunds, discounts, free delivery; real WhatsApp Business onboarding; voice calls; courier routing changes.

## Risks
| Risk | Mitigation |
|---|---|
| Double re-attempt (courier penalty) | Idempotency-Key, confirm before write, one message at a time |
| TMS 500s, 30 req/min | Backoff, rate limiter, handoff if a write fails |
| Lost webhook events | Poll the NDR feed |
| PII in AI logs | Mask before any LLM call or log |
| Wrong understanding | Customer confirms; repeated misses go to a human |
| Messaging after STOP | Opt-out endpoint plus local block list |
| Polling budget: 2,000 NDRs take 40+ calls | Poll limit; needs a queue at scale |

## Week 1 measurements
Reply rate, resolved without human, wrong-write count, handoff reasons, TMS failure rate, re-attempt success by reason and language.
