// Doc-independent resilience: rate limit (30/min per key), retries with backoff, idempotency.
export function rateLimiter(max = 28, windowMs = 60000, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const sent = [];
  let queue = Promise.resolve();
  return () => (queue = queue.then(async () => {
    while (sent.length >= max) {
      const wait = sent[0] + windowMs - Date.now();
      if (wait > 0) await sleep(wait);
      sent.shift();
    }
    sent.push(Date.now());
  }));
}

export function createRequester({ baseUrl, headers = {}, limit = rateLimiter(), retries = 5, fetchFn = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  return async function request(method, path, { body, idempotencyKey } = {}) {
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      await limit();
      try {
        const res = await fetchFn(baseUrl + path, {
          method,
          signal: AbortSignal.timeout(10000),
          headers: { ...headers, ...(body && { 'content-type': 'application/json' }), ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }) },
          body: body && JSON.stringify(body),
        });
        if (res.ok) return await res.json();
        lastError = Object.assign(new Error(`TMS ${res.status}`), { status: res.status, retryAfter: Number(res.headers?.get('retry-after')) || 0 });
        if (res.status !== 429 && res.status < 500) throw lastError; // our mistake: retrying will not help
      } catch (err) {
        if (err.status && err.status !== 429 && err.status < 500) throw err;
        lastError = err; // timeout or lost response: safe to retry because writes carry a key
      }
      if (attempt < retries) await sleep(Math.max((lastError.retryAfter ?? 0) * 1000, Math.min(8000, 500 * 2 ** attempt) + Math.random() * 250));
    }
    throw lastError;
  };
}
