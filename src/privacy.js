// Nothing personal leaves this process: use these before logging or calling an LLM.
export function maskPII(text, known = []) {
  let out = String(text);
  for (const value of known.filter(Boolean)) out = out.split(value).join('[REDACTED]');
  return out
    .replace(/(?<!\d)(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, '[PHONE]')
    .replace(/[\w.+-]+@[\w-]+\.\w+/g, '[EMAIL]')
    // any comma-separated run containing digits is treated as an address
    .replace(/[^.!?।\n]*\d[^,.!?।\n]*,[^.!?।\n]*/g, '[ADDRESS]')
    .replace(/\d{3,}/g, '[NUMBER]');
}

export function log(event, data = {}) {
  console.log(maskPII(JSON.stringify({ at: new Date().toISOString().slice(11, 19), event, ...data })));
}
