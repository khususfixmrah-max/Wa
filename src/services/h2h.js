import 'dotenv/config';

const BASE = (process.env.H2H_BASE_URL || 'https://api.h2h.id/api/trx').replace(/\/$/, '');
const auth = () => ({ memberID: process.env.H2H_MEMBER_ID, pin: process.env.H2H_PIN, password: process.env.H2H_PASSWORD });
function ensureConfigured() {
  const a = auth();
  if (!a.memberID || !a.pin || !a.password) throw new Error('Kredensial H2H belum lengkap. Isi H2H_MEMBER_ID, H2H_PIN, dan H2H_PASSWORD di .env.');
  return a;
}
async function get(path = '', params = {}) {
  const url = new URL(`${BASE}${path}`);
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.status === false) throw new Error(data.message || `H2H HTTP ${response.status}`);
  return data;
}
async function post(url, body, token = '') {
  const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(25000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) throw new Error(data.message || `H2H HTTP ${response.status}`);
  return data;
}
export const h2h = {
  configured: () => Boolean(process.env.H2H_MEMBER_ID && process.env.H2H_PIN && process.env.H2H_PASSWORD),
  balance: () => get('/balance', ensureConfigured()),
  pricelist: (type, extra = {}) => get('/pricelist', { ...ensureConfigured(), type, ...extra }),
  order: ({ product, dest, refID, qty, inquiry_id }) => get('', { ...ensureConfigured(), product, dest, refID, qty, inquiry_id }),
  // H2H documentation describes /trx/inquiry for PPOB. Parameters can vary by product/provider.
  inquiry: ({ product, dest, refID }) => get('/inquiry', { ...ensureConfigured(), product, dest, refID }),
  status: (refID) => get('/status', { ...ensureConfigured(), refID }),
  smmOrder: ({ service, target, quantity, refID, custom_comments }) => get('', { ...ensureConfigured(), type: 'smm', service, target, quantity, refID, custom_comments }),
  depositMethods: () => get('/deposit/methods', ensureConfigured()),
  createDeposit: (amount, method) => get('/deposit', { ...ensureConfigured(), amount, method }),
  depositStatus: (invoice) => get('/deposit/status', { ...ensureConfigured(), invoice }),
  checkPln: meter_id => post('https://api.h2h.id/api/pln/check', { meter_id }),
  checkGame: (game, user_id, zone_id) => post('https://api.h2h.id/api/game/check', { game, user_id, zone_id }),
  checkBill: (token, payload) => post('https://api.h2h.id/api/bill/check', payload, token)
};
