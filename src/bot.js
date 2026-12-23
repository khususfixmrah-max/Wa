import 'dotenv/config';
import { Client } from 'zaileys';
import qrcode from 'qrcode-terminal';
import crypto from 'node:crypto';
import { readDB, updateDB } from './utils/store.js';
import { normalizePhone, money } from './utils/security.js';
import { getCatalog, storePrice } from './services/catalog.js';
import { h2h } from './services/h2h.js';
import { createTopupRequest, reviewTopup } from './services/wallet.js';
import { checkoutSmm, syncTransaction } from './services/commerce.js';

const authType = process.env.WA_AUTH_TYPE === 'pairing' ? 'pairing' : 'qr';
const options = { sessionId: process.env.SESSION_ID || 'main', authType };
if (authType === 'pairing') options.phoneNumber = normalizePhone(process.env.WA_PHONE_NUMBER || '');
export const client = new Client(options);
const adminNumbers = new Set((process.env.ADMIN_NUMBERS || '').split(',').map(normalizePhone).filter(Boolean));
const jidPhone = (jid = '') => normalizePhone(jid.split('@')[0].split(':')[0]);
const isAdmin = jid => adminNumbers.has(jidPhone(jid));
const pendingSku = new Map();
const pendingInquiry = new Map();
const pendingCartCheckout = new Map();
const categories = ['pulsa', 'paket_data', 'pln', 'voucher_game', 'e_wallet', 'nominal_bebas', 'pascabayar', 'tagihan', 'streaming', 'paket_telp_sms'];
const menuText = user => `╔══════════════════════════╗\n      🛍️ *${process.env.APP_NAME || 'KIOS DIGITAL'}*\n╚══════════════════════════╝\n<blockquote>Halo, ${user?.name || 'Pelanggan'}!\nBelanja produk digital praktis, cepat, dan transparan.\n${user ? `ID: ${user.id} • Saldo: ${money(user.balance)}` : 'Daftar gratis untuk mulai berbelanja.'}</blockquote>\n\n┏━━━「 MENU TOKO 」━━━┓\n┃ 👤 Profil — *profil*\n┃ 🛍️ Katalog — *katalog*\n┃ 💰 Deposit — *deposit 50000*\n┃ 🧾 Riwayat — *riwayat*\n┃ 🔎 Status — *cek REFID*\n┗━━━━━━━━━━━━━━━━━━━━┛\n<blockquote>Butuh bantuan? Hubungi admin toko.\nKetik *daftar Nama Lengkap* untuk membuat akun.</blockquote>`;

async function sendMenu(jid) {
  const db = await readDB(); const user = db.users.find(x => x.phone === jidPhone(jid));
  await client.send(jid).buttons([{ id: 'profile', text: '👤 Profil' }, { id: 'catalog', text: '🛍️ Katalog' }, { id: 'history', text: '🧾 Riwayat' }], { title: process.env.APP_NAME || 'KIOS DIGITAL', text: menuText(user), footer: 'Layanan otomatis • Bantuan: admin' });
}
async function sendProfile(jid) {
  const db = await readDB(); const user = db.users.find(x => x.phone === jidPhone(jid));
  if (!user) return client.send(jid).text('Akun belum terdaftar. Ketik *daftar Nama Lengkap* untuk membuat akun.');
  const total = db.transactions.filter(x => x.userId === user.id && x.status === 'success').length;
  return client.send(jid).text(`🪪 *PROFIL PELANGGAN*\n<blockquote>Nama: ${user.name}\nUsername: @${user.username}\nID Pengguna: ${user.id}\nNomor: ${user.phone}\nEmail: ${user.email || '-'}\nSaldo: ${money(user.balance)}\nTotal belanja: ${money(user.totalSpent || 0)}\nLevel: ${user.level}\nTransaksi sukses: ${total}\nBergabung: ${new Date(user.createdAt).toLocaleDateString('id-ID')}</blockquote>\nKetik *menu* untuk kembali.`);
}
async function register(jid, name) {
  const phone = jidPhone(jid); const [rawName, rawEmail = ''] = String(name || '').split('|'); name = rawName.replace(/[<>]/g, '').trim(); const email = rawEmail.trim().toLowerCase();
  if (name.length < 2 || name.length > 40) return client.send(jid).text('Format: *daftar Nama Lengkap|email (opsional)*. Nama 2–40 karakter.');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return client.send(jid).text('Format email tidak valid.');
  const user = await updateDB(db => {
    if (db.settings?.allowRegistration === false) throw new Error('Pendaftaran sementara ditutup. Silakan hubungi admin.');
    let found = db.users.find(x => x.phone === phone); if (found) return { ...found, already: true };
    const username = `u${phone.slice(-7)}`;
    found = { id: `USR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, phone, name, email: email || null, username, balance: 0, level: 'BRONZE', totalSpent: 0, blocked: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), lastActiveAt: new Date().toISOString() };
    db.users.push(found); db.ledger.push({ id: `LED-${crypto.randomBytes(5).toString('hex')}`, userId: found.id, phone, type: 'registration', amount: 0, balanceAfter: 0, reference: found.id, createdAt: new Date().toISOString() }); return found;
  });
  await client.send(jid).text(user.already ? `Akun Anda sudah terdaftar, ${user.name}. Ketik *profil* untuk melihat akun.` : `✅ *PENDAFTARAN BERHASIL*\n<blockquote>Nama: ${user.name}\nID Pengguna: ${user.id}\nUsername: @${user.username}\nSaldo awal: ${money(user.balance)}\nLevel: ${user.level}</blockquote>\nSelamat berbelanja! Ketik *menu* untuk mulai.`);
}
async function showCatalog(jid, type = '') {
  try {
    const rows = await getCatalog(type); const open = rows.filter(x => String(x.status || 'OPEN').toUpperCase() === 'OPEN').slice(0, 10);
    if (!open.length) return client.send(jid).text('Produk belum tersedia. Coba kategori lain atau hubungi admin.');
    const db = await readDB(); const sections = [{ title: type ? `Produk ${type}` : 'Produk tersedia', rows: open.map(p => { const override = db.priceOverrides.find(x => x.code === String(p.code)); return { id: `sku:${p.code}`, title: String(p.name || p.code).slice(0, 24), description: `${money(override ? override.price : storePrice(p.price))} • ${p.code}`.slice(0, 72) }; }) }];
    await client.send(jid).list({ title: 'KATALOG TOKO', description: 'Pilih produk yang ingin dibeli.', buttonText: 'PILIH PRODUK', footerText: 'Harga dapat berubah mengikuti provider.', sections });
  } catch (e) { await client.send(jid).text(`Gagal mengambil katalog: ${e.message}`); }
}
async function createOrder(jid, code, dest, qty, inquiryId, quotedPrice) {
  const phone = jidPhone(jid); const refID = `STORE${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const prepared = await updateDB(db => {
    const user = db.users.find(x => x.phone === phone);
    if (!user || user.blocked) throw new Error('Akun tidak ditemukan atau diblokir. Ketik *daftar Nama Lengkap*.');
    const txDuplicate = db.transactions.some(x => x.refID === refID); if (txDuplicate) throw new Error('Gagal membuat referensi transaksi. Coba lagi.');
    return user.id;
  });
  let product;
  try {
    const all = (await Promise.all(categories.map(c => getCatalog(c).catch(() => [])))).flat();
    product = all.find(x => String(x.code).toUpperCase() === String(code).toUpperCase());
  } catch (error) { return client.send(jid).text(`Katalog tidak dapat diakses: ${error.message}`); }
  if (!product) return client.send(jid).text('Kode produk tidak ditemukan. Ketik *katalog* untuk melihat produk.');
  const isOpenDenom = String(product.type || '').toLowerCase().includes('bebas') || String(product.name || '').toLowerCase().includes('nominal bebas');
  const dbPricing = await readDB(); const override = dbPricing.priceOverrides.find(x => x.code === String(product.code));
  const basePrice = override ? Number(override.price) : storePrice(product.price);
  const price = inquiryId ? Number(quotedPrice || basePrice) : (isOpenDenom ? Number(qty) + basePrice : basePrice);
  if (isOpenDenom && (!Number.isSafeInteger(Number(qty)) || Number(qty) < 10000 || Number(qty) > 10000000 || Number(qty) % 1000 !== 0)) return client.send(jid).text('Produk nominal bebas wajib memakai qty kelipatan Rp1.000, rentang Rp10.000–Rp10.000.000. Format: beli KODE TUJUAN QTY.');
  if (qty && !isOpenDenom) return client.send(jid).text('Produk nominal tetap tidak menerima parameter qty.');
  if (!Number.isSafeInteger(price) || price <= 0) return client.send(jid).text('Harga produk tidak valid. Silakan hubungi admin.');
  const reserved = await updateDB(db => {
    const user = db.users.find(x => x.id === prepared);
    if (!user || user.blocked) return { error: 'Akun tidak tersedia.' };
    if (user.balance < price) return { error: `Saldo tidak cukup. Harga ${money(price)}, saldo ${money(user.balance)}. Ketik *deposit ${Math.max(10000, price - user.balance)}* untuk meminta isi saldo.` };
    user.balance -= price;
    db.transactions.push({ refID, userId: user.id, phone, code: product.code, productName: product.name || product.code, dest, providerPrice: Number(product.price || 0), price, status: 'processing', refunded: false, createdAt: new Date().toISOString() });
    db.ledger.push({ id: `LED-${crypto.randomBytes(5).toString('hex')}`, userId: user.id, phone, type: 'purchase_reserve', amount: -price, balanceAfter: user.balance, reference: refID, createdAt: new Date().toISOString() });
    return { userId: user.id, balance: user.balance };
  });
  if (reserved.error) return client.send(jid).text(reserved.error);
  try {
    const result = await h2h.order({ product: product.code, dest, refID, qty: isOpenDenom ? qty : undefined, inquiry_id: inquiryId });
    await updateDB(db => { const tx = db.transactions.find(x => x.refID === refID); if (tx) { tx.provider = result.data; tx.status = result.data?.transaction_status || 'pending'; } });
    await client.send(jid).text(`🧾 *PESANAN DITERIMA*\n<blockquote>Ref: ${refID}\nProduk: ${product.name || product.code}\nTujuan: ${dest}\nHarga: ${money(price)}\nSaldo tersisa: ${money(reserved.balance)}\nStatus: Diproses</blockquote>\nKetik *cek ${refID}* untuk memantau transaksi.`);
  } catch (e) {
    const uncertain = e.name === 'TimeoutError' || e.name === 'AbortError' || e.name === 'TypeError';
    await updateDB(db => { const tx = db.transactions.find(x => x.refID === refID); if (!tx) return; tx.error = e.message; if (uncertain) { tx.status = 'unknown'; tx.needsReview = true; return; } if (!tx.refunded) { const user = db.users.find(x => x.id === tx.userId); if (user) { user.balance += price; tx.refunded = true; db.ledger.push({ id: `LED-${crypto.randomBytes(5).toString('hex')}`, userId: user.id, phone, type: 'order_refund', amount: price, balanceAfter: user.balance, reference: refID, createdAt: new Date().toISOString() }); } } tx.status = 'failed'; });
    await client.send(jid).text(uncertain ? `⚠️ Koneksi provider terputus saat mengirim order. Status belum dapat dipastikan, saldo ditahan sementara agar tidak terjadi pesanan ganda. Simpan Ref: ${refID} lalu ketik *cek ${refID}* atau hubungi admin.\n${e.message}` : `❌ Order ditolak provider. Saldo toko dikembalikan jika sudah terpotong.\n${e.message}`);
  }
}
async function checkStatus(jid, refID) {
  try {
    const before = await readDB(); const owned = before.transactions.find(x => x.refID === refID && x.phone === jidPhone(jid));
    if (!owned) return client.send(jid).text('Transaksi tidak ditemukan pada akun Anda.');
    const updated = await syncTransaction(refID); const d = updated?.latestStatus || {};
    await client.send(jid).text(`📦 *STATUS TRANSAKSI*\n<blockquote>Ref: ${refID}\nProduk: ${d.product_name || d.service_name || updated.productName || '-'}\nStatus: ${d.status_label || d.transaction_status || updated.status || '-'}\nTujuan: ${d.destination || d.target || updated.dest}\nSN: ${d.serial_number || d.provider_message || '-'}${updated.refunded ? '\nSaldo dikembalikan: Ya' : ''}</blockquote>`);
  } catch (e) { await client.send(jid).text(`Gagal cek status: ${e.message}`); }
}
async function requestDeposit(jid, rawAmount) {
  const amount = Number(rawAmount);
  try {
    const deposit = await createTopupRequest(jidPhone(jid), amount);
    await client.send(jid).text(`💰 *PERMINTAAN DEPOSIT DIBUAT*\n<blockquote>ID: ${deposit.id}\nNominal: ${money(deposit.amount)}\nStatus: Menunggu verifikasi admin</blockquote>\nSilakan hubungi admin untuk instruksi pembayaran. Saldo baru masuk setelah pembayaran diverifikasi admin.`);
    for (const admin of adminNumbers) { try { await client.send(`${admin}@s.whatsapp.net`).text(`🔔 Deposit menunggu verifikasi\nID: ${deposit.id}\nNomor: ${deposit.phone}\nNominal: ${money(deposit.amount)}\nSetujui: admin deposit approve ${deposit.id}\nTolak: admin deposit reject ${deposit.id}`); } catch {} }
  } catch (e) { await client.send(jid).text(e.message); }
}
async function handleAdmin(jid, text) {
  if (!isAdmin(jid)) return;
  const parts = text.trim().split(/\s+/); const action = (parts[1] || '').toLowerCase();
  if (action === 'saldo') {
    const phone = normalizePhone(parts[2]); const amount = Number(parts[3]);
    if (!phone || !Number.isSafeInteger(amount) || amount === 0) return client.send(jid).text('Format: *admin saldo 628xxx 50000* (gunakan angka negatif untuk mengurangi).');
    const result = await updateDB(db => { const u = db.users.find(x => x.phone === phone); if (!u) return null; u.balance += amount; db.ledger.push({ id: `LED-${crypto.randomBytes(5).toString('hex')}`, userId: u.id, phone, type: 'admin_adjustment', amount, balanceAfter: u.balance, reference: 'whatsapp-admin', createdAt: new Date().toISOString() }); return u; });
    return client.send(jid).text(result ? `Saldo ${result.name} sekarang ${money(result.balance)}.` : 'Pengguna tidak ditemukan.');
  }
  if (action === 'deposit' && parts[2] === 'list') {
    const db = await readDB(); const rows = db.deposits.filter(x => x.status === 'pending').slice(-15);
    return client.send(jid).text(rows.length ? `📥 *DEPOSIT MENUNGGU*\n${rows.map(x => `${x.id} • ${x.phone} • ${money(x.amount)}`).join('\n')}` : 'Tidak ada deposit yang menunggu.');
  }
  if (action === 'deposit' && ['approve', 'reject'].includes(parts[2]) && parts[3]) {
    try { const result = await reviewTopup(parts[3], parts[2], jidPhone(jid)); await client.send(`${result.user.phone}@s.whatsapp.net`).text(result.deposit.status === 'success' ? `✅ Deposit ${result.deposit.id} disetujui. Saldo baru: ${money(result.user.balance)}.` : `❌ Deposit ${result.deposit.id} ditolak.`); return client.send(jid).text(`Deposit ${result.deposit.id}: ${result.deposit.status}.`); }
    catch (e) { return client.send(jid).text(e.message); }
  }
  if (action === 'deposit') return client.send(jid).text('Format: *admin deposit list* atau *admin deposit approve ID* / *admin deposit reject ID*.');
  if (action === 'smm') { const result = await h2h.pricelist('smm'); const rows = (result.data || []).slice(0, 15); return client.send(jid).text(rows.length ? `📣 *LAYANAN SMM*\n${rows.map(x => `${x.id}. ${x.name} — ${money(x.price_per_1k)}/1K (min ${x.min}, max ${x.max})`).join('\n')}\n\nFormat order: *smm beli ID TARGET JUMLAH*` : 'Layanan SMM belum tersedia.'); }
  if (action === 'hcoin') { const b = await h2h.balance(); return client.send(jid).text(`Saldo HCoin provider: ${money(b.data?.balance)}`); }
  return client.send(jid).text('Perintah admin: *admin saldo*, *admin deposit list*, *admin deposit approve ID*, *admin deposit reject ID*, *admin hcoin*, *admin smm*.');
}
async function handleText(msg) {
  const jid = msg.key?.remoteJid ?? msg.sender?.jid; if (!jid || jid.endsWith('@g.us')) return;
  const text = String(msg.text || '').trim(); const lower = text.toLowerCase(); if (!text) return;
  try {
    const cartQueue = pendingCartCheckout.get(jid);
    if (cartQueue?.length && /^\d{5,25}(?:\|\d{1,8})?$/.test(text)) { const item = cartQueue.shift(); await createOrder(jid, item.code, text, item.qty); if (cartQueue.length) await client.send(jid).text(`Berikutnya: *${cartQueue[0].code}*. Kirim nomor/ID tujuan berikutnya.`); else { pendingCartCheckout.delete(jid); await updateDB(db => { const user = db.users.find(x => x.phone === jidPhone(jid)); if (user) db.carts = db.carts.filter(x => x.userId !== user.id); }); await client.send(jid).text('Proses checkout keranjang selesai. Periksa status masing-masing Ref ID melalui *riwayat*.'); } return; }
    const selectedCode = pendingSku.get(jid);
    if (selectedCode && !lower.startsWith('admin ') && !lower.startsWith('menu') && !lower.startsWith('daftar ') && !lower.startsWith('profil') && !lower.startsWith('deposit ')) {
      if (/^\d{5,25}(?:\|\d{1,8})?(?:\s+\d{4,8})?$/.test(text)) { pendingSku.delete(jid); const bits = text.split(/\s+/); return createOrder(jid, selectedCode, bits[0], bits[1] ? Number(bits[1]) : undefined); }
      return client.send(jid).text(`Nomor tujuan belum valid. Masukkan nomor/ID tujuan untuk produk ${selectedCode}.`);
    }
    if (lower === 'menu' || lower === 'start' || lower === 'hai' || lower === 'halo') return sendMenu(jid);
    if (lower.startsWith('daftar ')) return register(jid, text.slice(7).trim());
    if (lower === 'profil' || lower === 'profile') return sendProfile(jid);
    if (lower.startsWith('ubahprofil ')) { const [name, email = ''] = text.slice(10).split('|'); const updated = await updateDB(db => { const u = db.users.find(x => x.phone === jidPhone(jid)); if (!u || u.blocked) return null; const clean = name.trim().replace(/[<>]/g, ''); const mail = email.trim().toLowerCase(); if (clean.length < 2 || clean.length > 40 || (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail))) throw new Error('Nama/email tidak valid.'); u.name = clean; u.email = mail || null; u.updatedAt = new Date().toISOString(); return u; }); return client.send(jid).text(updated ? 'Profil berhasil diperbarui. Ketik *profil* untuk melihatnya.' : 'Akun tidak ditemukan atau diblokir.'); }
    if (lower === 'produk' || lower === 'katalog') return showCatalog(jid);
    if (lower.startsWith('katalog ')) return showCatalog(jid, lower.slice(8).trim());
    if (lower.startsWith('keranjang tambah ')) { const [, , code, qtyRaw] = text.split(/\s+/); if (!code) return client.send(jid).text('Format: *keranjang tambah KODE [QTY]*'); const db = await readDB(); const user = db.users.find(x => x.phone === jidPhone(jid) && !x.blocked); if (!user) return client.send(jid).text('Daftar/login terlebih dahulu.'); const product = (await Promise.all(categories.map(c => getCatalog(c).catch(() => [])))).flat().find(x => String(x.code).toUpperCase() === code.toUpperCase()); if (!product) return client.send(jid).text('Kode produk tidak ditemukan.'); await updateDB(state => { state.carts.push({ id: `CART-${crypto.randomBytes(4).toString('hex')}`, userId: user.id, code: product.code, name: product.name || product.code, qty: qtyRaw ? Number(qtyRaw) : null, createdAt: new Date().toISOString() }); }); return client.send(jid).text(`🛒 ${product.name || product.code} ditambahkan ke keranjang. Ketik *keranjang* untuk melihat atau *checkout* untuk melanjutkan.`); }
    if (lower === 'keranjang') { const db = await readDB(); const user = db.users.find(x => x.phone === jidPhone(jid)); const rows = db.carts.filter(x => x.userId === user?.id); return client.send(jid).text(rows.length ? `🛒 *KERANJANG ANDA*\n${rows.map((x,i) => `${i+1}. ${x.name} (${x.code})${x.qty ? ` • qty ${x.qty}` : ''}`).join('\n')}\n\nKetik *checkout* untuk mengisi tujuan satu per satu.` : 'Keranjang masih kosong. Tambahkan produk dengan *keranjang tambah KODE*.'); }
    if (lower === 'keranjang kosong') { const db = await readDB(); const user = db.users.find(x => x.phone === jidPhone(jid)); await updateDB(state => { state.carts = state.carts.filter(x => x.userId !== user?.id); }); return client.send(jid).text('Keranjang dikosongkan.'); }
    if (lower === 'checkout') { const db = await readDB(); const user = db.users.find(x => x.phone === jidPhone(jid)); if (!user) return client.send(jid).text('Daftar terlebih dahulu.'); const rows = db.carts.filter(x => x.userId === user.id); if (!rows.length) return client.send(jid).text('Keranjang masih kosong.'); pendingCartCheckout.set(jid, rows.map(x => ({ code: x.code, qty: x.qty }))); return client.send(jid).text(`Checkout dimulai. Kirim nomor/ID tujuan untuk produk *${rows[0].code}*. Pesanan diproses satu per satu.`); }
    if (lower.startsWith('deposit ')) return requestDeposit(jid, text.slice(8).trim());
    if (lower === 'saldo') { const db = await readDB(); const u = db.users.find(x => x.phone === jidPhone(jid)); return client.send(jid).text(u ? `Saldo toko Anda: ${money(u.balance)}` : 'Daftar dahulu dengan *daftar Nama Lengkap*.'); }
    if (lower.startsWith('cek ')) return checkStatus(jid, text.slice(4).trim());
    if (lower.startsWith('inquiry ')) { const [, code, dest] = text.split(/\s+/); if (!code || !dest) return client.send(jid).text('Format: *inquiry KODE NOMOR_PELANGGAN*.'); const result = await h2h.inquiry({ product: code, dest, refID: `INQ${Date.now()}` }); const d = result.data || {}; pendingInquiry.set(jid, { code, dest, inquiry_id: d.inquiry_id, quotedPrice: Number(d.grand_total || d.total_amount || d.bill_amount || d.price || 0) + Math.max(0, Number(process.env.STORE_MARGIN || 0)) }); return client.send(jid).text(`🔎 *HASIL INQUIRY*\n<blockquote>Produk: ${d.product_name || code}\nPelanggan: ${d.customer_name || '-'}\nTagihan: ${money(d.bill_amount || d.total_amount || d.price || 0)}\nAdmin: ${money(d.admin_fee || 0)}\nInquiry ID: ${d.inquiry_id || '-'}\nBerlaku sampai: ${d.expired_at || 'sesuai ketentuan provider'}</blockquote>Jika data benar, ketik *bayar-inquiry* untuk melanjutkan. Saldo akan dipotong saat order dibuat.`); }
    if (lower === 'bayar-inquiry') { const q = pendingInquiry.get(jid); if (!q?.inquiry_id) return client.send(jid).text('Belum ada inquiry aktif.'); pendingInquiry.delete(jid); return createOrder(jid, q.code, q.dest, undefined, q.inquiry_id, q.quotedPrice); }
    if (lower.startsWith('smm beli ')) { const [, , service, target, quantity] = text.split(/\s+/); if (!service || !target || !quantity) return client.send(jid).text('Format: *smm beli ID_LAYANAN TARGET JUMLAH*.'); const result = await checkoutSmm({ phone: jidPhone(jid), service, target, quantity: Number(quantity) }); return client.send(jid).text(`📣 *ORDER SMM DITERIMA*\n<blockquote>Ref: ${result.refID}\nBiaya: ${money(result.price)}\nSaldo tersisa: ${money(result.balanceAfter)}</blockquote>Ketik *cek ${result.refID}* untuk memantau.`); }
    if (lower.startsWith('beli ')) { const [, code, dest, qty] = text.split(/\s+/); if (!code || !dest) return client.send(jid).text('Format: *beli KODEPRODUK NOMOR_TUJUAN [QTY]*'); return createOrder(jid, code, dest, qty ? Number(qty) : undefined); }
    if (lower === 'riwayat') { const db = await readDB(); const list = db.transactions.filter(x => x.phone === jidPhone(jid)).slice(-7).reverse(); return client.send(jid).text(list.length ? `🧾 *RIWAYAT TERAKHIR*\n${list.map(x => `• ${x.refID} — ${x.productName || x.code} — ${money(x.price)} — ${x.status}`).join('\n')}` : 'Belum ada transaksi.'); }
    if (lower.startsWith('admin ')) return handleAdmin(jid, text);
    return client.send(jid).text('Perintah tidak dikenali. Ketik *menu* untuk melihat pilihan.');
  } catch (error) { console.error('[BOT]', error); await client.send(jid).text(`Terjadi kendala: ${error.message}`); }
}
client.on('qr', ({ qrString }) => { console.log('\nScan QR WhatsApp > Perangkat Tertaut:\n'); qrcode.generate(qrString, { small: true }); });
client.on('pairing-code', ({ code, expiresAt }) => console.log(`Kode pairing: ${code} (kedaluwarsa ${new Date(expiresAt).toLocaleTimeString('id-ID')})`));
client.on('connect', ({ me }) => console.log(`[WA] Terhubung: ${me?.id || 'akun tersambung'}`));
client.on('text', handleText);
client.on('button-click', async tap => {
  const jid = tap.key?.remoteJid ?? tap.sender?.jid; if (!jid) return;
  if (tap.buttonId === 'profile') return sendProfile(jid);
  if (tap.buttonId === 'catalog') return showCatalog(jid);
  if (tap.buttonId === 'history') return handleText({ key: { remoteJid: jid }, text: 'riwayat' });
});
client.on('list-select', async tap => {
  const jid = tap.key?.remoteJid ?? tap.sender?.jid; if (!jid) return;
  const rowId = tap.rowId || '';
  if (rowId.startsWith('sku:')) { const code = rowId.slice(4); pendingSku.set(jid, code); await client.send(jid).text(`Produk *${code}* dipilih.\nKetik nomor tujuan untuk melanjutkan pembelian.`); }
});
client.on('error', error => console.error('[ZAILEYS]', error));
export async function notifyWhatsApp(phone, message) { const jid = `${normalizePhone(phone)}@s.whatsapp.net`; return client.send(jid).text(message); }
