import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';
import { readDB, updateDB } from './utils/store.js';
import { safeEqual, money } from './utils/security.js';
import { h2h } from './services/h2h.js';
import { notifyWhatsApp } from './bot.js';
import { reviewTopup } from './services/wallet.js';
import { runStatusSweep, syncTransaction } from './services/commerce.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const sessions = new Map();
const sessionSecret = process.env.SESSION_SECRET || '';
const adminUser = process.env.DASHBOARD_USER || 'admin';
const adminPass = process.env.DASHBOARD_PASSWORD || '';
if (sessionSecret.length < 32 || adminPass.length < 12 || adminPass.startsWith('GANTI_')) console.warn('[SECURITY] Ganti SESSION_SECRET dan DASHBOARD_PASSWORD di .env sebelum dipublikasikan.');
app.disable('x-powered-by');
app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], scriptSrc: ["'self'"], imgSrc: ["'self'", 'data:'] } } }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: true, legacyHeaders: false }));
app.use(express.static('public'));
function sign(value) { return crypto.createHmac('sha256', sessionSecret || 'unsafe-dev-secret').update(value).digest('hex'); }
function setSession(res) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { role: 'admin', expires: Date.now() + 8 * 60 * 60 * 1000 });
  res.setHeader('Set-Cookie', `store_session=${token}.${sign(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
}
function auth(req, res, next) {
  const raw = req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith('store_session='))?.slice('store_session='.length) || '';
  const [token, signature] = raw.split('.'); const session = sessions.get(token);
  if (!token || !signature || !safeEqual(signature, sign(token)) || !session || session.expires < Date.now()) {
    if (token) sessions.delete(token);
    return res.status(401).json({ error: 'Silakan login kembali.' });
  }
  req.role = session.role; next();
}
app.post('/api/login', rateLimit({ windowMs: 15 * 60_000, limit: 8 }), (req, res) => {
  const { username, password } = req.body || {};
  if (sessionSecret.length < 32 || !adminPass || adminPass.startsWith('GANTI_')) return res.status(503).json({ error: 'Konfigurasi keamanan belum siap. Atur DASHBOARD_PASSWORD dan SESSION_SECRET di .env.' });
  if (!safeEqual(username, adminUser) || !safeEqual(password, adminPass)) return res.status(401).json({ error: 'Username atau password salah.' });
  setSession(res); res.json({ ok: true });
});
app.post('/api/logout', auth, (req, res) => {
  const raw = req.headers.cookie?.split(';').map(x => x.trim()).find(x => x.startsWith('store_session='))?.slice('store_session='.length) || '';
  sessions.delete(raw.split('.')[0]); res.setHeader('Set-Cookie', 'store_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); res.json({ ok: true });
});
app.get('/api/me', auth, (req, res) => res.json({ role: req.role }));
app.get('/api/dashboard', auth, async (req, res) => {
  const db = await readDB(); const today = new Date().toISOString().slice(0, 10);
  res.json({ users: db.users.length, transactions: db.transactions.length, pending: db.transactions.filter(x => ['pending', 'processing', 'unknown', 'submitting'].includes(x.status)).length, pendingDeposits: db.deposits.filter(x => x.status === 'pending').length, today: db.transactions.filter(x => x.createdAt?.startsWith(today)).length, h2hConfigured: h2h.configured(), recent: db.transactions.slice(-10).reverse().map(x => ({ ...x, priceLabel: money(x.price) })) });
});
app.get('/api/users', auth, async (req, res) => { const db = await readDB(); res.json(db.users.map(({ passwordHash, ...u }) => u)); });
app.post('/api/users/:id/balance', auth, async (req, res) => {
  const amount = Number(req.body.amount);
  if (!Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 100_000_000) return res.status(400).json({ error: 'Nominal harus bilangan bulat dan tidak boleh nol.' });
  const result = await updateDB(db => { const user = db.users.find(x => x.id === req.params.id); if (!user) return null; user.balance = Number(user.balance || 0) + amount; db.ledger.push({ id: `LED-${crypto.randomBytes(5).toString('hex')}`, userId: user.id, phone: user.phone, type: 'admin_adjustment', amount, balanceAfter: user.balance, reference: 'dashboard-admin', createdAt: new Date().toISOString() }); return { id: user.id, balance: user.balance }; });
  if (!result) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
  res.json({ ok: true, ...result });
});
app.get('/api/transactions', auth, async (req, res) => { const db = await readDB(); res.json(db.transactions.slice().reverse()); });
app.get('/api/deposits', auth, async (req, res) => { const db = await readDB(); res.json(db.deposits.slice().reverse()); });
app.post('/api/deposits/:id/review', auth, async (req, res) => {
  try {
    const result = await reviewTopup(req.params.id, req.body?.decision, 'dashboard-admin');
    try { await notifyWhatsApp(result.user.phone, result.deposit.status === 'success' ? `✅ Deposit ${result.deposit.id} disetujui. Saldo baru: ${money(result.user.balance)}.` : `❌ Deposit ${result.deposit.id} ditolak. Hubungi admin jika ada pertanyaan.`); } catch (error) { console.error('[WA NOTIFY]', error.message); }
    res.json({ ok: true, status: result.deposit.status, balance: result.user.balance });
  } catch (error) { res.status(400).json({ error: error.message }); }
});
app.get('/api/ledger', auth, async (req, res) => { const db = await readDB(); res.json(db.ledger.slice().reverse().slice(0, 250)); });
app.get('/api/h2h/balance', auth, async (req, res) => { try { const data = await h2h.balance(); res.json(data); } catch (e) { res.status(502).json({ error: e.message }); } });
app.get('/api/h2h/pricelist', auth, async (req, res) => { try { const data = await h2h.pricelist(req.query.type || undefined); res.json(data); } catch (e) { res.status(502).json({ error: e.message }); } });


app.get('/api/h2h/smm-pricelist', auth, async (req, res) => { try { res.json(await h2h.pricelist('smm', { platform: req.query.platform })); } catch (e) { res.status(502).json({ error: e.message }); } });
app.get('/api/h2h/deposit-methods', auth, async (req, res) => { try { res.json(await h2h.depositMethods()); } catch (e) { res.status(502).json({ error: e.message }); } });
app.post('/api/h2h/deposit', auth, async (req, res) => { try { const amount = Number(req.body.amount); if (!Number.isSafeInteger(amount) || amount < 10000) return res.status(400).json({ error: 'Minimal deposit HCoin Rp10.000.' }); res.json(await h2h.createDeposit(amount, String(req.body.method || ''))); } catch (e) { res.status(502).json({ error: e.message }); } });
app.get('/api/h2h/deposit/:invoice', auth, async (req, res) => { try { res.json(await h2h.depositStatus(req.params.invoice)); } catch (e) { res.status(502).json({ error: e.message }); } });
app.post('/api/transactions/:refID/sync', auth, async (req, res) => { try { const tx = await syncTransaction(req.params.refID); if (!tx) return res.status(404).json({ error: 'Transaksi tidak ditemukan.' }); res.json({ ok: true, transaction: tx }); } catch (e) { res.status(502).json({ error: e.message }); } });
app.post('/api/users/:id/block', auth, async (req, res) => { const result = await updateDB(db => { const u = db.users.find(x => x.id === req.params.id); if (!u) return null; u.blocked = Boolean(req.body.blocked); db.auditLogs.push({ action: u.blocked ? 'user_block' : 'user_unblock', userId: u.id, at: new Date().toISOString() }); return { id: u.id, blocked: u.blocked }; }); if (!result) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' }); res.json({ ok: true, ...result }); });
app.put('/api/prices/:code', auth, async (req, res) => { const price = Number(req.body.price); if (!Number.isSafeInteger(price) || price < 0 || price > 100000000) return res.status(400).json({ error: 'Harga harus bilangan bulat Rp0–Rp100.000.000.' }); const item = await updateDB(db => { let row = db.priceOverrides.find(x => x.code === req.params.code); if (!row) { row = { code: req.params.code }; db.priceOverrides.push(row); } row.price = price; row.updatedAt = new Date().toISOString(); db.auditLogs.push({ action: 'price_update', code: row.code, price, at: row.updatedAt }); return row; }); res.json({ ok: true, item }); });
app.delete('/api/prices/:code', auth, async (req, res) => { await updateDB(db => { db.priceOverrides = db.priceOverrides.filter(x => x.code !== req.params.code); db.auditLogs.push({ action: 'price_override_delete', code: req.params.code, at: new Date().toISOString() }); }); res.json({ ok: true }); });
app.get('/api/prices', auth, async (req, res) => { const db = await readDB(); res.json(db.priceOverrides); });
app.get('/api/settings', auth, async (req, res) => { const db = await readDB(); res.json(db.settings); });
app.put('/api/settings', auth, async (req, res) => { const allowed = ['storeName', 'maintenance', 'allowRegistration', 'supportContact']; const result = await updateDB(db => { for (const key of allowed) if (req.body[key] !== undefined) db.settings[key] = key === 'maintenance' || key === 'allowRegistration' ? Boolean(req.body[key]) : String(req.body[key]).slice(0, 100); db.auditLogs.push({ action: 'settings_update', at: new Date().toISOString() }); return db.settings; }); res.json({ ok: true, settings: result }); });
app.get('/api/backup', auth, async (req, res) => { const db = await readDB(); res.setHeader('content-type', 'application/json'); res.setHeader('content-disposition', `attachment; filename="store-backup-${new Date().toISOString().slice(0,10)}.json"`); res.send(JSON.stringify(db, null, 2)); });
app.post('/api/restore', auth, async (req, res) => { const payload = req.body; if (!payload || !Array.isArray(payload.users) || !Array.isArray(payload.transactions) || !Array.isArray(payload.deposits)) return res.status(400).json({ error: 'Format backup tidak valid.' }); await updateDB(db => { for (const key of ['users','transactions','deposits','callbacks','ledger','carts','priceOverrides','auditLogs']) if (Array.isArray(payload[key])) db[key] = payload[key]; if (payload.settings && typeof payload.settings === 'object') db.settings = { ...db.settings, ...payload.settings }; db.auditLogs.push({ action: 'database_restore', at: new Date().toISOString() }); }); res.json({ ok: true }); });
app.get('/api/audit', auth, async (req, res) => { const db = await readDB(); res.json(db.auditLogs.slice(-300).reverse()); });

async function handleH2HCallback(req, res) {
  const body = req.body || {}; const query = req.query || {}; const key = query.key || body.key || '';
  if (process.env.H2H_WEBHOOK_KEY && !safeEqual(key, process.env.H2H_WEBHOOK_KEY)) return res.status(401).send('Invalid callback key');
  const refID = String(query.refid || body.ref_id || '');
  if (!refID) return res.status(400).send('Missing refid');
  const event = { refID, message: String(query.message || ''), body, receivedAt: new Date().toISOString() };
  const result = await updateDB(db => {
    db.callbacks.push(event); if (db.callbacks.length > 500) db.callbacks.shift();
    const tx = db.transactions.find(x => x.refID === refID); if (!tx) return null;
    tx.callback = event;
    const message = event.message.toUpperCase();
    const status = body.transaction_status || (message.includes('SUKSES') ? 'success' : message.includes('GAGAL') ? 'failed' : 'pending');
    const previousStatus = tx.status; tx.status = status;
    if (['success', 'completed'].includes(status) && !tx.settled) { const user = db.users.find(x => x.id === tx.userId); if (user) user.totalSpent = Number(user.totalSpent || 0) + Number(tx.price || 0); tx.settled = true; tx.settledAt = new Date().toISOString(); }
    if ((status === 'failed' || status === 'partial') && !tx.refunded) {
      const user = db.users.find(x => x.id === tx.userId);
      if (user) { const refundAmount = status === 'partial' ? Number(body.refund_amount || 0) : Number(tx.price || 0); if (refundAmount > 0) user.balance = Number(user.balance || 0) + refundAmount; tx.refunded = refundAmount > 0; db.ledger.push({ id: `LED-${crypto.randomBytes(5).toString('hex')}`, userId: user.id, phone: user.phone, type: 'transaction_refund', amount: refundAmount, balanceAfter: user.balance, reference: refID, createdAt: new Date().toISOString() }); }
    }
    return { tx, phone: tx.phone };
  });
  if (result?.phone && ['success', 'failed', 'completed', 'partial'].includes(result.tx.status)) {
    const statusText = result.tx.status.toUpperCase();
    try { await notifyWhatsApp(result.phone, `📦 Update transaksi ${refID}: ${statusText}.${result.tx.refunded ? ' Saldo telah dikembalikan.' : ''}`); } catch (error) { console.error('[WA NOTIFY]', error.message); }
  }
  res.status(200).send('OK');
}
app.get('/callback/h2h', handleH2HCallback);
app.post('/callback/h2h', handleH2HCallback);
app.get('/health', (req, res) => res.json({ ok: true, service: 'whatsapp-store-zaileys', time: new Date().toISOString() }));
app.use((req, res, next) => { if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/callback/') || req.path === '/health') return next(); res.sendFile(process.cwd() + '/public/index.html'); });
app.use((err, req, res, next) => { console.error('[HTTP]', err); res.status(500).json({ error: 'Terjadi kesalahan server.' }); });
app.listen(PORT, process.env.HOST || '0.0.0.0', () => console.log(`[WEB] Dashboard aktif di http://localhost:${PORT}`));
if (process.env.STATUS_POLLING !== 'false') { const interval = Math.max(60, Number(process.env.STATUS_POLL_INTERVAL_SECONDS || 180)) * 1000; setInterval(() => runStatusSweep().catch(e => console.error('[STATUS SWEEP]', e.message)), interval).unref(); }
