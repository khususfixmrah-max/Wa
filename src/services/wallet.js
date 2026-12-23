import crypto from 'node:crypto';
import { updateDB } from '../utils/store.js';

export async function createTopupRequest(phone, amount) {
  if (!Number.isSafeInteger(amount) || amount < 10000 || amount > 10000000) throw new Error('Nominal deposit harus Rp10.000–Rp10.000.000.');
  return updateDB(db => {
    const user = db.users.find(x => x.phone === phone && !x.blocked);
    if (!user) throw new Error('Akun tidak ditemukan atau diblokir.');
    const id = `DP-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const deposit = { id, userId: user.id, phone, amount, status: 'pending', createdAt: new Date().toISOString() };
    db.deposits.push(deposit);
    return deposit;
  });
}
export async function reviewTopup(id, decision, admin = 'admin') {
  if (!['approve', 'reject'].includes(decision)) throw new Error('Keputusan tidak valid.');
  return updateDB(db => {
    const deposit = db.deposits.find(x => x.id === id);
    if (!deposit) throw new Error('Permintaan deposit tidak ditemukan.');
    if (deposit.status !== 'pending') throw new Error('Permintaan ini sudah diproses.');
    const user = db.users.find(x => x.id === deposit.userId);
    if (!user) throw new Error('Pengguna deposit tidak ditemukan.');
    deposit.status = decision === 'approve' ? 'success' : 'rejected';
    deposit.reviewedAt = new Date().toISOString();
    deposit.reviewedBy = admin;
    if (decision === 'approve') {
      user.balance = Number(user.balance || 0) + deposit.amount;
      db.ledger.push({ id: `LED-${crypto.randomBytes(5).toString('hex')}`, userId: user.id, phone: user.phone, type: 'topup', amount: deposit.amount, balanceAfter: user.balance, reference: deposit.id, createdAt: new Date().toISOString() });
    }
    return { deposit, user };
  });
}
