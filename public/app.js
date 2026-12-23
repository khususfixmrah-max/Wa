const $ = id => document.getElementById(id);
async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json', ...(options.headers || {}) }, ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `HTTP ${response.status}`);
  return data;
}
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function showApp() { $('login').hidden = true; $('app').hidden = false; loadDashboard(); }
async function loadDashboard() {
  try {
    const d = await api('/api/dashboard');
    $('users').textContent = d.users; $('transactions').textContent = d.transactions; $('pending').textContent = d.pending; $('today').textContent = d.today;
    $('pendingDeposits').textContent = d.pendingDeposits;
    $('providerState').textContent = d.h2hConfigured ? 'TERKONFIGURASI' : 'BELUM DIATUR'; $('providerState').style.color = d.h2hConfigured ? '#287a43' : '#b3261e';
    $('recent').innerHTML = d.recent.length ? d.recent.map(x => `<tr><td>${esc(x.refID)}</td><td>${esc(x.productName || x.code)}</td><td>${esc(x.priceLabel || x.price)}</td><td><span class="status ${esc(x.status)}">${esc(String(x.status).toUpperCase())}</span></td></tr>`).join('') : '<tr><td colspan="4">Belum ada transaksi.</td></tr>';
  } catch (e) { if (e.message.includes('login')) $('app').hidden = true; }
}
function output(value) { $('toolOutput').textContent = value; }
$('loginForm').addEventListener('submit', async e => { e.preventDefault(); $('loginError').textContent = ''; const form = new FormData(e.currentTarget); try { await api('/api/login', { method: 'POST', body: JSON.stringify({ username: form.get('username'), password: form.get('password') }) }); showApp(); } catch (err) { $('loginError').textContent = err.message; } });
$('logout').addEventListener('click', async () => { try { await api('/api/logout', { method: 'POST' }); } finally { $('app').hidden = true; $('login').hidden = false; } });
$('refresh').addEventListener('click', loadDashboard);
$('hcoin').addEventListener('click', async () => { output('Mengambil saldo HCoin…'); try { const d = await api('/api/h2h/balance'); output(`Saldo HCoin: ${d.data?.balance_formatted ?? d.data?.balance ?? 'Tidak tersedia'}`); } catch (e) { output(e.message); } });
$('usersBtn').addEventListener('click', async () => { output('Memuat pelanggan…'); try { const rows = await api('/api/users'); output(rows.length ? rows.map(x => `${x.name} • ${x.phone} • ${x.id}\nSaldo: Rp${Number(x.balance || 0).toLocaleString('id-ID')} • ${x.blocked ? 'DIBLOKIR' : 'AKTIF'}`).join('\n\n') : 'Belum ada pelanggan.'); } catch (e) { output(e.message); } });
$('txBtn').addEventListener('click', async () => { output('Memuat transaksi…'); try { const rows = await api('/api/transactions'); output(rows.length ? rows.slice(0, 20).map(x => `${x.refID} • ${x.productName || x.code} • Rp${Number(x.price || 0).toLocaleString('id-ID')} • ${x.status}${x.refunded ? ' • REFUND' : ''}`).join('\n') : 'Belum ada transaksi.'); } catch (e) { output(e.message); } });
$('depositBtn').addEventListener('click', async () => {
  output('Memuat permintaan deposit…');
  try {
    const rows = await api('/api/deposits');
    if (!rows.length) return output('Belum ada permintaan deposit.');
    $('toolOutput').innerHTML = rows.slice(0, 20).map(x => `<div class="deposit-row"><div><b>${esc(x.id)}</b><br><small>${esc(x.phone)} • Rp${Number(x.amount).toLocaleString('id-ID')} • ${esc(x.status)}</small></div>${x.status === 'pending' ? `<div class="actions"><button class="btn mini approve" data-id="${esc(x.id)}">SETUJUI</button><button class="btn mini reject" data-id="${esc(x.id)}">TOLAK</button></div>` : ''}</div>`).join('');
    $('toolOutput').querySelectorAll('.approve,.reject').forEach(button => button.addEventListener('click', async () => {
      button.disabled = true;
      try { await api(`/api/deposits/${encodeURIComponent(button.dataset.id)}/review`, { method: 'POST', body: JSON.stringify({ decision: button.classList.contains('approve') ? 'approve' : 'reject' }) }); await loadDashboard(); $('depositBtn').click(); }
      catch (error) { output(error.message); }
    }));
  } catch (e) { output(e.message); }
});
$('ledgerBtn').addEventListener('click', async () => { output('Memuat buku saldo…'); try { const rows = await api('/api/ledger'); output(rows.length ? rows.slice(0, 40).map(x => `${x.createdAt?.slice(0, 19).replace('T', ' ')} • ${x.phone} • ${x.type} • ${x.amount >= 0 ? '+' : ''}Rp${Number(x.amount).toLocaleString('id-ID')} • saldo Rp${Number(x.balanceAfter).toLocaleString('id-ID')}`).join('\n') : 'Belum ada catatan saldo.'); } catch (e) { output(e.message); } });
(async () => { try { await api('/api/me'); showApp(); } catch {} })();

$('smmBtn')?.addEventListener('click', async () => { output('Mengambil daftar layanan SMM…'); try { const d = await api('/api/h2h/smm-pricelist'); const rows = d.data || []; output(rows.slice(0, 60).map(x => `${x.id} • ${x.name} • Rp${Number(x.price_per_1k).toLocaleString('id-ID')}/1K • min ${x.min} / max ${x.max}`).join('\n') || 'Layanan SMM kosong.'); } catch (e) { output(e.message); } });
$('priceBtn')?.addEventListener('click', async () => { output('Memuat harga khusus…'); try { const rows = await api('/api/prices'); output(rows.length ? rows.map(x => `${x.code} • Rp${Number(x.price).toLocaleString('id-ID')}`).join('\n') : 'Belum ada harga khusus. Atur melalui API PUT /api/prices/:kode dengan body {"price":12345}. Harga ini menggantikan harga dasar provider.'); } catch (e) { output(e.message); } });
$('auditBtn')?.addEventListener('click', async () => { output('Memuat log aktivitas…'); try { const rows = await api('/api/audit'); output(rows.length ? rows.slice(0, 50).map(x => `${x.at} • ${x.action} • ${x.userId || x.code || ''}`).join('\n') : 'Belum ada log aktivitas.'); } catch (e) { output(e.message); } });
$('backupBtn')?.addEventListener('click', () => { window.location.assign('/api/backup'); });
$('settingsBtn')?.addEventListener('click', async () => { output('Memuat pengaturan toko…'); try { const s = await api('/api/settings'); output(JSON.stringify(s, null, 2) + '\nUbah melalui API PUT /api/settings.'); } catch (e) { output(e.message); } });
