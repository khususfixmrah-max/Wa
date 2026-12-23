# WhatsApp Store Zaileys V3 — Full Store System

Aplikasi toko digital WhatsApp berbasis Node.js ESM, package `zaileys`, dashboard admin Neobrutalism, dan integrasi H2H.ID. Proyek ini dikembangkan dari V2 dan mempertahankan struktur data serta folder sesi `.zaileys`.

## Fitur V3

### WhatsApp
- Koneksi QR Code atau Pairing Code melalui `WA_AUTH_TYPE=qr|pairing`.
- Registrasi pelanggan, profil, username, ID pelanggan, level, saldo, riwayat.
- Katalog produk H2H dan pilihan produk melalui list interaktif.
- Checkout pulsa, paket data, PLN prabayar, voucher game, e-wallet, paket telp/SMS.
- Produk nominal bebas: parameter `qty` kelipatan Rp1.000 (Rp10.000–Rp10.000.000).
- Inquiry PPOB melalui `/trx/inquiry`, lalu order dengan `inquiry_id` melalui perintah `bayar-inquiry`.
- Order SMM dan validasi batas minimum/maksimum layanan.
- Deposit internal pelanggan dengan persetujuan admin.
- Cek status, riwayat, notifikasi, perintah admin.

### Dashboard Admin
- Login admin berbasis cookie HttpOnly, rate limit, Helmet.
- Statistik pelanggan, transaksi, transaksi aktif, deposit.
- Daftar pelanggan, transaksi, deposit, buku mutasi saldo.
- Setujui/tolak deposit dan penyesuaian saldo pelanggan.
- Cek saldo HCoin, pricelist H2H, daftar layanan SMM.
- Pengaturan harga per SKU (override), pengaturan toko, log audit.
- Unduh backup JSON dan endpoint restore terautentikasi.
- Sinkronisasi status transaksi manual dan polling otomatis.

### H2H.ID
- Balance, pricelist, order reguler, inquiry, status.
- Order SMM, pricelist SMM.
- Metode deposit HCoin, membuat deposit HCoin, cek status deposit.
- Cek PLN dan akun game.
- Callback GET transaksi reguler dan POST SMM.

## Penting: dua saldo berbeda
1. Saldo pelanggan adalah dompet internal pada database toko.
2. HCoin adalah saldo merchant H2H.ID yang digunakan untuk membayar provider.

Endpoint deposit H2H mengisi HCoin merchant, **bukan** saldo pelanggan. Deposit pelanggan di V3 tetap menggunakan permintaan deposit dan verifikasi admin. Pembayaran pelanggan otomatis via QRIS/VA memerlukan akun/payment-gateway yang dipilih, kredensial merchant, URL callback dan skema signature resmi. Jangan mengkredit saldo dari screenshot atau callback tanpa verifikasi signature.

## Persyaratan
- Node.js 20+.
- Akun WhatsApp khusus bot disarankan.
- Akun H2H.ID aktif, H2H diaktifkan, PIN/password H2H dibuat, dan IP server masuk whitelist.
- Server publik dengan HTTPS untuk callback H2H.

## Instalasi Termux Android
```bash
pkg update -y && pkg upgrade -y
pkg install nodejs-lts unzip -y
unzip whatsapp-store-zaileys-v3.zip
cd whatsapp-store-zaileys
cp .env.example .env
nano .env
npm install --legacy-peer-deps
npm run check
npm start
```

Dashboard: `http://localhost:3000`

## Konfigurasi
- `WA_AUTH_TYPE=qr` untuk QR atau `pairing` untuk Pairing Code.
- `WA_PHONE_NUMBER=628...` untuk pairing, tanpa tanda `+`.
- `ADMIN_NUMBERS=628xxx,628yyy` untuk admin WhatsApp.
- Ganti `DASHBOARD_PASSWORD` (minimal 12 karakter) dan `SESSION_SECRET` (minimal 32 karakter acak).
- Isi `H2H_MEMBER_ID`, `H2H_PIN`, `H2H_PASSWORD`.
- `H2H_WEBHOOK_KEY` harus sama dengan Webhook Key pada dashboard H2H.
- `STORE_MARGIN` adalah margin umum toko dalam Rupiah.
- `STATUS_POLLING=true` mengaktifkan pemeriksaan transaksi aktif; interval minimum 60 detik.

Buat secret:
```bash
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

## Perintah pelanggan
```text
menu
daftar Nama Lengkap|email (opsional)
profil
ubahprofil Nama Baru|email (opsional)
katalog
katalog pulsa
keranjang tambah KODE [QTY]
keranjang
checkout
keranjang kosong
saldo
deposit 50000
beli KODEPRODUK NOMOR_TUJUAN
beli KODE_NOMINAL_BEBAS NOMOR_HP 50000
inquiry KODE_PPOB NOMOR_PELANGGAN
bayar-inquiry
smm beli ID_LAYANAN TARGET JUMLAH
cek REFID
riwayat
```

Produk nominal tetap tidak menerima `qty`. Nominal bebas wajib mengirim qty sesuai ketentuan H2H. PPOB harus inquiry lebih dulu; periksa nama dan nilai tagihan sebelum mengetik `bayar-inquiry`.

## Perintah admin WhatsApp
```text
admin deposit list
admin deposit approve ID
admin deposit reject ID
admin saldo 628xxx 50000
admin hcoin
admin smm
```

## API dashboard (semua endpoint `/api/*` memerlukan login kecuali login)
- `GET /api/dashboard`, `/api/users`, `/api/transactions`, `/api/deposits`, `/api/ledger`
- `POST /api/users/:id/balance`, `POST /api/users/:id/block`
- `POST /api/deposits/:id/review`
- `GET /api/h2h/balance`, `/api/h2h/pricelist`, `/api/h2h/smm-pricelist`, `/api/h2h/deposit-methods`
- `POST /api/h2h/deposit`, `GET /api/h2h/deposit/:invoice`
- `POST /api/transactions/:refID/sync`
- `GET /api/prices`, `PUT /api/prices/:code`, `DELETE /api/prices/:code`
- `GET /api/settings`, `PUT /api/settings`, `GET /api/audit`
- `GET /api/backup`, `POST /api/restore`

## Callback H2H
Set URL callback di H2H menjadi `https://domain-anda/callback/h2h`. Transaksi reguler diterima via GET, SMM via POST. Isi `H2H_WEBHOOK_KEY` bila menggunakan webhook key. Callback yang tidak cocok dengan referensi transaksi akan dicatat dan tidak mengubah saldo pelanggan.

## Database, backup dan keamanan
- JSON store cocok untuk satu proses / toko kecil; bukan database transaksi untuk multi-instance atau trafik besar.
- Lakukan backup sebelum upgrade. Saat mengganti V2 ke V3, salin `data/db.json` lama ke folder `data/` V3 dan salin folder sesi `.zaileys` agar akun WA serta data pelanggan tetap terjaga. Salin kredensial lama ke `.env` V3 secara manual. Simpan semuanya secara privat.
- Jangan membagikan file backup karena berisi data pelanggan.
- Restore menimpa data inti database. Hanya lakukan pada dashboard admin dan setelah membuat backup terbaru.
- Gunakan HTTPS, firewall, password kuat, dan batasi akses dashboard.
- H2H menggunakan GET query sesuai dokumentasi provider; jangan mencatat URL request lengkap karena memuat kredensial.

## Batasan yang harus diketahui
- Belum ada payment gateway pelanggan spesifik yang terpasang; otomatisasi QRIS/VA pelanggan tidak dapat diaktifkan tanpa memilih penyedia dan kredensial API.
- Inquiry menggunakan endpoint `/trx/inquiry` sebagaimana ringkasan dokumentasi. Nama parameter inquiry dapat berbeda untuk produk/provider; uji dengan SKU H2H yang diaktifkan.
- Callback reguler H2H berupa pesan teks. Interpretasi status dilakukan berdasarkan field callback atau kata SUKSES/GAGAL; verifikasi status provider tetap dapat dilakukan lewat polling.
- Kompatibilitas button/list bergantung pada versi Zaileys dan kemampuan WhatsApp akun. Uji di nomor percobaan.
- Pemeriksaan sintaks tidak membuktikan API provider aktif atau koneksi WhatsApp berhasil. Lakukan transaksi uji nominal kecil sebelum produksi.

## Pemeriksaan
```bash
npm run check
```
