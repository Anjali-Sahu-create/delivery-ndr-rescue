// In-memory stand-in for local development and tests. NOT the real Dellivery API.
export function createFakeTms(ndrs = [demoNdr()]) {
  const writes = new Map();
  const optedOut = new Set();
  return {
    writes,
    optedOut,
    async getNdr(awb) { return ndrs.find((n) => n.awb === awb) ?? null; },
    async checkPincode(pin) { return /^[1-9]\d{5}$/.test(pin); },
    async writeOutcome(ndr, action, key) {
      writes.set(key, { awb: ndr.awb, ...action });
      return action.type === 'prepaid' ? { payment_link: `https://pay.example/${ndr.awb}` } : {};
    },
    async optOut(ndr) { optedOut.add(ndr.customer.phone); },
  };
}

export function demoNdr(extra = {}) {
  return { ndr_id: 'NDRDEMO1', awb: 'DEMO1', brand: 'Plum', reason_code: 'CUSTOMER_NOT_REACHABLE', payment_mode: 'COD', cod_amount: 499, customer: { name: 'Demo User', phone: '9000000000', preferred_language: 'en' }, address: { line1: '1, Demo Road', city: 'Pune', pincode: '411021' }, ...extra };
}
