import crypto from 'node:crypto';
import { readDB, updateDB } from '../utils/store.js';
import { h2h } from './h2h.js';
import { storePrice } from './catalog.js';

const id = prefix => `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
const now = () => new Date().toISOString();
export async function priceFor(product) {
  const db = await readDB();
  const override = db.priceOverrides.find(x => x.code === String(product.code));
  return override ? Number(override.price) : storePrice(product.price);
}
export async function checkoutRegular({ phone, product, dest, qty, inquiryId }) {
  const refID = id('ST');
  const price = await priceFor(product);
  if (!Number.isSafeInteger(price) || price <= 0) throw new Error('Harga produk tidak valid atau perlu inquiry.');
  const tx = await updateDB(db => {
    const user = db.users.find(x => x.phone === phone && !x.blocked);
    if (!user) throw new Error('Akun tidak ditemukan atau diblokir.');
    if (db.transactions.some(x => x.refID === refID)) throw new Error('Referensi duplikat, silakan ulangi.');
    if (user.balance < price) throw new Error(`Saldo tidak cukup. Harga Rp${price.toLocaleString('id-ID')}, saldo Rp${Number(user.balance).toLocaleString('id-ID')}.`);
    user.balance -= price;
    const item = { refID, userId: user.id, phone, code: product.code, productName: product.name || product.code, dest, qty: qty || null, price, providerPrice: Number(product.price || 0), status: 'submitting', refunded: false, createdAt: now() };
    db.transactions.push(item);
    db.ledger.push({ id: id('LED'), userId: user.id, phone, type: 'purchase_reserve', amount: -price, balanceAfter: user.balance, reference: refID, createdAt: now() });
    return { ...item, balanceAfter: user.balance };
  });
  try {
    const result = await h2h.order({ product: product.code, dest, refID, qty, inquiry_id: inquiryId });
    await updateDB(db => { const item = db.transactions.find(x => x.refID === refID); if (item) { item.provider = result.data; item.status = result.data?.transaction_status || 'pending'; item.submittedAt = now(); } });
    return { refID, price, balanceAfter: tx.balanceAfter, provider: result.data };
  } catch (error) {
    const uncertain = ['TimeoutError', 'AbortError', 'TypeError'].includes(error.name);
    await updateDB(db => {
      const item = db.transactions.find(x => x.refID === refID); if (!item) return;
      item.error = error.message; item.status = uncertain ? 'unknown' : 'failed'; item.needsReview = uncertain;
      if (!uncertain && !item.refunded) refund(db, item);
    });
    throw new Error(uncertain ? `Status order belum dapat dipastikan. Saldo ditahan untuk mencegah order ganda. Ref: ${refID}` : `Order ditolak provider: ${error.message}`);
  }
}
function refund(db, tx, amount = tx.price) {
  if (tx.refunded) return;
  const user = db.users.find(x => x.id === tx.userId); if (!user) return;
  const value = Math.max(0, Number(amount) || 0); user.balance = Number(user.balance || 0) + value; tx.refunded = true; tx.refundAmount = value;
  db.ledger.push({ id: id('LED'), userId: user.id, phone: user.phone, type: 'transaction_refund', amount: value, balanceAfter: user.balance, reference: tx.refID, createdAt: now() });
}
export async function syncTransaction(refID) {
  const provider = await h2h.status(refID); const data = provider.data || {};
  return updateDB(db => {
    const tx = db.transactions.find(x => x.refID === refID); if (!tx) return null;
    tx.latestStatus = data;
    const previousStatus = tx.status;
    const status = String(data.transaction_status || tx.status).toLowerCase();
    tx.status = status;
    if (['success', 'completed'].includes(status) && !tx.settled) { const user = db.users.find(x => x.id === tx.userId); if (user) user.totalSpent = Number(user.totalSpent || 0) + Number(tx.price || 0); tx.settled = true; tx.settledAt = now(); }
    if (['failed'].includes(status) && !tx.refunded) refund(db, tx);
    if (status === 'partial' && !tx.refunded && Number(data.refund_amount) > 0) refund(db, tx, Number(data.refund_amount));
    tx.updatedAt = now();
    return tx;
  });
}
export async function checkoutSmm({ phone, service, target, quantity, custom_comments }) {
  const refID = id('SMM');
  const qty = Number(quantity);
  if (!Number.isSafeInteger(qty) || qty < 1) throw new Error('Jumlah SMM tidak valid.');
  const list = await h2h.pricelist('smm');
  const item = (list.data || []).find(x => String(x.id) === String(service));
  if (!item) throw new Error('Layanan SMM tidak ditemukan.');
  if (qty < Number(item.min) || qty > Number(item.max)) throw new Error(`Jumlah harus ${item.min}–${item.max}.`);
  if (String(item.type).toLowerCase().includes('custom') && !custom_comments) throw new Error('Layanan ini wajib menggunakan custom_comments.');
  const price = Math.ceil(Number(item.price_per_1k) * qty / 1000) + Math.max(0, Number(process.env.STORE_MARGIN || 0));
  const reserved = await updateDB(db => {
    const user = db.users.find(x => x.phone === phone && !x.blocked); if (!user) throw new Error('Akun tidak ditemukan atau diblokir.');
    if (user.balance < price) throw new Error('Saldo tidak cukup.');
    user.balance -= price;
    const tx = { refID, userId: user.id, phone, type: 'smm', service: String(service), productName: item.name, dest: target, qty, price, status: 'submitting', refunded: false, createdAt: now() };
    db.transactions.push(tx); db.ledger.push({ id: id('LED'), userId: user.id, phone, type: 'smm_reserve', amount: -price, balanceAfter: user.balance, reference: refID, createdAt: now() });
    return { balanceAfter: user.balance };
  });
  try {
    const result = await h2h.smmOrder({ service, target, quantity: qty, refID, custom_comments });
    await updateDB(db => { const tx = db.transactions.find(x => x.refID === refID); if (tx) { tx.provider = result.data; tx.status = result.data?.transaction_status || 'pending'; } });
    return { refID, price, balanceAfter: reserved.balanceAfter, provider: result.data };
  } catch (error) {
    const uncertain = ['TimeoutError', 'AbortError', 'TypeError'].includes(error.name);
    await updateDB(db => { const tx = db.transactions.find(x => x.refID === refID); if (!tx) return; tx.status = uncertain ? 'unknown' : 'failed'; tx.needsReview = uncertain; tx.error = error.message; if (!uncertain) refund(db, tx); });
    throw new Error(uncertain ? `Status SMM belum pasti. Saldo ditahan. Ref: ${refID}` : error.message);
  }
}
export async function runStatusSweep() {
  const db = await readDB();
  const active = db.transactions.filter(x => ['pending', 'processing', 'unknown', 'submitting'].includes(x.status)).slice(-40);
  for (const tx of active) { try { await syncTransaction(tx.refID); } catch (e) { console.warn('[STATUS SWEEP]', tx.refID, e.message); } }
}
