// Real Dellivery TMS adapter.
import { createRequester } from './http.js';

export function createTms(apiKey, { baseUrl = process.env.TMS_BASE_URL, ...options } = {}) {
  const request = createRequester({ baseUrl, headers: { authorization: `Bearer ${apiKey}` }, ...options });
  const shipment = (awb) => `/v1/shipments/${encodeURIComponent(awb)}`;
  const items = (body) => (Array.isArray(body) ? body : body.data ?? body.items ?? body.events ?? body.results ?? body.ndrs ?? (body.awb ? [body] : []));

  return {
    async getNdr(awb) {
      return items(await request('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`))[0] ?? null;
    },
    async listOpenNdrs(limit = Infinity) {
      const all = [];
      for (let page = 1; page && all.length < limit; ) {
        const body = await request('GET', `/v1/ndr?status=open&page=${page}&per_page=50`);
        all.push(...items(body));
        page = body.next_page;
      }
      return all.slice(0, limit);
    },
    async checkPincode(pin) {
      try {
        const body = await request('GET', `/v1/pincodes/${pin}`);
        return body.serviceable !== false;
      } catch (err) {
        if ([400, 404, 422].includes(err.status)) return false;
        throw err;
      }
    },
    async writeOutcome(ndr, action, idempotencyKey) {
      const routes = {
        reattempt: ['reattempt', { date: action.date, slot: action.slot, note: 'Confirmed by customer on chat' }],
        address_update: ['address', { line1: action.line1, landmark: action.landmark, city: ndr.address.city, pincode: action.pincode }],
        prepaid: ['payment-mode', { mode: 'prepaid' }],
        rto: ['rto', { reason: 'Customer confirmed on chat' }],
      };
      const [path, body] = routes[action.type];
      return request('POST', `${shipment(ndr.awb)}/${path}`, { body, idempotencyKey });
    },
    async optOut(ndr, idempotencyKey) {
      return request('POST', `${shipment(ndr.awb)}/opt-out`, { body: {}, idempotencyKey });
    },
  };
}
