# PNJ Piutang

Web internal PT Prosperitas Nusatama Jaya untuk membaca laporan **282 Sisa Piutang (Aging) Per Nama Sales**
dan menghitung, per sales, berapa pelanggan yang fakturnya lewat batas kuning (default 20 hari) dan merah (default 30 hari).

- Alamat: `https://piutang.prosperitasnusatama.com` (hanya bisa dibuka dari jaringan kantor)
- Server: Windows Server kantor, Node.js, port `8092`, lewat Cloudflare Tunnel `form-materai`
- Dikelola: Help Desk IT

## Cara kerja

1. Pengguna upload file `.xls`/`.xlsx` hasil export sistem.
2. File **dibaca di browser** (SheetJS). File asli dan detail faktur **tidak pernah dikirim ke server**.
3. Browser mengirim **ringkasan per sales** ke `POST /api/catat`. Server menambahkan IP, perangkat, dan waktu,
   lalu menyimpannya **terenkripsi AES-256-GCM** di satu file SQLite `pnj-piutang.db`.
4. Riwayat **tidak bisa dibuka dari web**. Riwayat hanya dibaca di server lewat terminal: `node riwayat.js`.

Aturan hitung: satu pelanggan dihitung **sekali per sales**, masuk ke kategori faktur **paling lamanya**.
Contoh: pelanggan dengan faktur 42 hari dan 25 hari hanya dihitung di kolom merah.

## Struktur

```
web/                 halaman (HTML/CSS/JS), tanpa CDN luar
  parser.js          logika baca laporan + hitung (dipakai juga oleh tes)
  app.js             tampilan, export Excel (ExcelJS)
  kelompok.js        daftar kelompok sales untuk tampilan khusus (mis. KHUSUS RIZKI)
  vendor/            SheetJS 0.20.3 (cdn.sheetjs.com, bukan npm 0.18.5 yang rentan), ExcelJS 4.4.0
  fonts/             Montserrat + Inter (OFL), di-host sendiri
server/
  server.js          server web + cek IP kantor + header keamanan + POST /api/catat
  penyimpanan.js     SQLite + enkripsi (dipakai server.js dan riwayat.js)
  riwayat.js         baca riwayat di terminal (filter, CSV, verifikasi)
  pasang-server.ps1  pasang sebagai tugas otomatis Windows (jalan saat server menyala)
  config.contoh.json contoh konfigurasi
tes/
  uji-parser.js      23 uji parser + kelompok (data contoh palsu)
  uji-server.js      12 uji server: IP, CSRF, validasi, enkripsi, riwayat
```

## Pasang di Windows Server

Kebutuhan: Node.js **22.13 LTS atau lebih baru** (sudah terpasang untuk Form Materai dan Kotak Saran).

1. Salin seluruh folder repo ke `D:\IT-PNJ\pnj-piutang\app` (folder `web` dan `server` harus bersebelahan).
2. Buka PowerShell **sebagai Administrator**, lalu:
   ```powershell
   cd D:\IT-PNJ\pnj-piutang\app\server
   powershell -ExecutionPolicy Bypass -File .\pasang-server.ps1
   ```
   Skrip membuat `config.json`, folder `Data` dan `Kunci` (hanya bisa dibuka Administrators dan SYSTEM),
   tugas otomatis **Server PNJ Piutang**, lalu mengetes `http://localhost:8092/api/health`.
3. **Backup `D:\IT-PNJ\pnj-piutang\Kunci\kunci.key`** ke flashdisk IT. Tanpa file itu, riwayat tidak bisa dibuka.
4. Cloudflare Zero Trust > Networks > Tunnels > `form-materai` > Public Hostname > Add:
   `piutang` . `prosperitasnusatama.com` → Service `HTTP` `localhost:8092`.
5. Cloudflare dashboard > `prosperitasnusatama.com` > Security > WAF > Custom rules > Create rule:
   - Name: `PNJ Piutang hanya kantor`
   - Expression (Edit expression):
     ```
     (http.host eq "piutang.prosperitasnusatama.com" and not ip.src in {IP_PUBLIK_KANTOR})
     ```
   - Action: **Block**

   Ganti `IP_PUBLIK_KANTOR` dengan IP publik kantor (cek di https://cloudflare.com/cdn-cgi/trace dari PC kantor, baris `ip=`).

Dengan langkah 5, permintaan dari luar kantor diblok di Cloudflare sebelum sampai ke server.
Server juga mengecek IP lagi (lapis kedua) dan hanya mendengarkan `127.0.0.1`.

## Konfigurasi (`server/config.json`)

| Kunci | Arti |
|---|---|
| `host` | `127.0.0.1` = hanya bisa diakses lewat tunnel/server itu sendiri. Ubah ke `0.0.0.0` bila ingin dibuka langsung dari LAN (`http://IP-SERVER:8092`). |
| `port` | default `8092` (8090 Form Materai, 8091 Kotak Saran) |
| `dataDir` | folder `pnj-piutang.db` dan `logs\` |
| `fileKunci` | lokasi `kunci.key` (32 byte, base64). Dibuat otomatis saat server pertama jalan. |
| `ipKantor` | `["auto"]` = IP publik server ini (server ada di kantor). Bisa ditambah IP/CIDR, mis. `["auto", "103.10.20.0/29"]`. |
| `izinkanLanLangsung` | `true` = akses langsung dari IP privat LAN diizinkan (hanya berlaku bila `host` = `0.0.0.0`) |
| `trustCloudflare` | pakai header `CF-Connecting-IP`, **hanya** bila koneksi datang dari server itu sendiri (cloudflared) |
| `batasCatatPerJam` | batas `POST /api/catat` per IP per jam |

Bila IP publik kantor **berubah-ubah** (bukan IP statis), aturan WAF di langkah 5 tidak cocok.
Ganti dengan **Cloudflare Access** (login email kantor) untuk hostname ini.

## Membaca riwayat (di server)

```powershell
cd D:\IT-PNJ\pnj-piutang\app\server
node riwayat.js                                   # daftar semua import
node riwayat.js --dari 2026-12-01 --sampai 2026-12-31
node riwayat.js --id 12                           # ringkasan per sales satu import
node riwayat.js --sales ahmadi                    # import yang memuat sales ini
node riwayat.js --csv D:\HR\riwayat-piutang.csv   # simpan ke CSV (dibuka di Excel)
node riwayat.js --verifikasi                      # cek tidak ada catatan yang diubah atau dihapus
```

Yang tercatat per import: waktu, nama file, SHA-256 file, periode laporan, ambang hari, IP, perangkat
(browser dan OS), lewat domain atau LAN, dan ringkasan per sales (jumlah pelanggan merah/kuning, faktur telat,
SISA telat, SISA total). **Tidak** tercatat: file asli, nama pelanggan, nomor faktur.

Belum ada login, jadi "siapa" tercatat sebagai IP dan perangkat, bukan nama orang.

## Keamanan

| Risiko | Penanganan |
|---|---|
| Akses dari luar kantor | Cloudflare WAF block + cek IP di server + server hanya listen `127.0.0.1` |
| Pemalsuan header IP | `CF-Connecting-IP` hanya dipercaya dari koneksi lokal (cloudflared) |
| XSS dari isi Excel | data ditulis dengan `textContent`, CSP `script-src 'self'` tanpa inline script/style |
| Formula injection saat export | teks diawali `= + - @` diberi tanda `'` (Excel dan CSV) |
| Library rentan | SheetJS 0.20.3 resmi (CVE-2023-30533 sudah diperbaiki), semua library di-host sendiri |
| File berbahaya | cek ekstensi, ukuran ≤ 15 MB, dan tanda tangan file (OLE/ZIP); macro tidak dibaca |
| CSRF | `POST` harus JSON, `Origin`/`Sec-Fetch-Site` harus sama situs |
| Spam / isi rusak | validasi ketat, maksimal 512 KB, batas laju per IP |
| Path traversal | hanya file yang dimuat dari folder `web` saat start yang bisa diminta |
| Database dicuri | isi tiap baris AES-256-GCM, kunci di folder terpisah ber-ACL |
| Catatan diubah/dihapus | GCM + AAD (id, waktu) mendeteksi perubahan; `--verifikasi` melaporkan nomor yang hilang |
| Clickjacking, sniffing | `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, HSTS, `Referrer-Policy: no-referrer` |

## Kelompok sales (KHUSUS RIZKI)

Tombol **Kelompok sales** di layar ringkasan (dan pilihan **Tampilan sales** di layar upload) menyaring
ringkasan, detail, dan Export Excel ke sales tertentu saja. Link langsung:
`https://piutang.prosperitasnusatama.com/#khusus-rizki`.

Daftarnya ada di `web/kelompok.js`. Nama dicocokkan utuh tanpa nomor HP, jadi `WIDA` tidak ikut menarik
`MAKUKU-WIDA`. Ejaan berbeda di laporan ditulis di `cocok` (Riska = `ARISKA`, Zulkifli = `JULKIFLI`).
Nama yang belum ada di file tetap boleh ada di daftar; otomatis ikut begitu muncul di laporan. Log yang dicatat
ke server tetap ringkasan semua sales. Setelah mengubah `kelompok.js`, restart tugas server (lihat Update).

## Print

Tombol **Print** di ringkasan dan **Print sales ini** di detail mencetak apa yang sedang tampil (kelompok,
filter telat, pencarian) dalam format A4 dengan logo, tanggal cetak, dan warna merah/kuning. Untuk PDF,
pilih **Save as PDF** di jendela print.

## Tes

```bash
node tes/uji-parser.js
node tes/uji-server.js
```

Jangan pernah commit file laporan asli. `.gitignore` sudah menolak `*.xls`, `*.xlsx`, `*.csv`, `*.db`, dan `*.key`.

## Update

Setelah mengganti file di `web/`, naikkan angka `?v=` di `index.html` lalu restart tugas:
`Restart-ScheduledTask` tidak ada, jadi pakai `Stop-ScheduledTask "Server PNJ Piutang"; Start-ScheduledTask "Server PNJ Piutang"`.
