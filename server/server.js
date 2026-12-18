/*
 * PNJ Piutang — server kecil untuk Windows Server kantor.
 *   - menyajikan file web (folder ../web) HANYA untuk jaringan kantor
 *   - POST /api/catat : menyimpan ringkasan per sales + log import, terenkripsi (SQLite)
 *   - TIDAK ada endpoint untuk membaca riwayat; riwayat dibaca di server lewat: node riwayat.js
 *
 * Kebutuhan: Node.js 22.13+ (modul bawaan node:sqlite). Tanpa paket npm.
 * Jalankan: node server.js --config config.json [--verbose]
 */
'use strict';
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const S = require('./penyimpanan');

// ---------- argumen ----------
const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  console.log([
    'Pemakaian: node server.js [--config <file.json>] [--verbose]',
    '  --config   file konfigurasi JSON (default: config.json di folder server.js)',
    '  --verbose  tampilkan log DEBUG'
  ].join('\n'));
  process.exit(0);
}
const argVal = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const VERBOSE = argv.includes('--verbose') || argv.includes('--debug');
const CONFIG_PATH = path.resolve(argVal('--config') || path.join(__dirname, 'config.json'));

function fatal(msg) { console.error(`[FATAL] ${msg}`); process.exit(2); }

let cfg;
try { cfg = S.bacaConfig(CONFIG_PATH); } catch (e) { fatal(e.message); }
fs.mkdirSync(path.join(cfg.dataDir, 'logs'), { recursive: true });

// ---------- log ----------
const tglLokal = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: cfg.zonaWaktu, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
function log(level, msg, extra) {
  if (level === 'DEBUG' && !VERBOSE) return;
  const now = new Date();
  const line = JSON.stringify({ t: now.toISOString(), level, msg, ...(extra || {}) });
  (level === 'ERROR' || level === 'WARN' ? console.error : console.log)(line);
  try { fs.appendFileSync(path.join(cfg.dataDir, 'logs', `server-${tglLokal(now)}.log`), line + '\n'); } catch { /* disk penuh / terkunci */ }
}

// ---------- kunci & database ----------
let kunci, db;
try {
  const k = S.muatKunci(cfg.fileKunci, true);
  kunci = k.kunci;
  if (k.baru) {
    log('WARN', 'Kunci enkripsi BARU dibuat. Backup file ini ke tempat aman (tanpa kunci, riwayat tidak bisa dibuka).', { file: cfg.fileKunci });
  }
  ({ db } = S.bukaDb(cfg));
} catch (e) { fatal(e.message); }

// ---------- file web (dimuat ke memori; hanya file di daftar ini yang bisa diminta) ----------
const WEB_DIR = path.resolve(__dirname, '..', 'web');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml'
};
const FILES = new Map();
(function muatWeb(dir, awal) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    const rel = awal + ent.name;
    if (ent.isDirectory()) { muatWeb(full, rel + '/'); continue; }
    const ext = path.extname(ent.name).toLowerCase();
    if (!MIME[ext] || ent.name === 'README.md') continue;
    const isi = fs.readFileSync(full);
    FILES.set('/' + rel, { isi, type: MIME[ext], etag: '"' + crypto.createHash('sha256').update(isi).digest('base64url').slice(0, 22) + '"' });
  }
}(WEB_DIR, ''));
if (!FILES.has('/index.html')) fatal(`index.html tidak ditemukan di ${WEB_DIR}`);
log('INFO', 'File web dimuat', { jumlah: FILES.size, dir: WEB_DIR });

// ---------- akses: hanya jaringan kantor ----------
const normalIp = (ip) => String(ip || '').trim().replace(/^::ffff:/i, '');
const ipLoopback = (ip) => ip === '::1' || /^127\./.test(ip);
function ipPrivat(ip) {
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip) || ipLoopback(ip) || /^f[cd]/i.test(ip) || /^fe80:/i.test(ip);
}
// ipKantor boleh berisi IP tunggal atau CIDR IPv4/IPv6, mis. "103.10.20.30" atau "103.10.20.0/29"
const daftarIzin = new net.BlockList();
for (const x of cfg.ipKantor) {
  const s = String(x).trim();
  if (s === 'auto' || !s) continue;
  const [alamat, pref] = s.split('/');
  const tipe = net.isIPv6(alamat) ? 'ipv6' : net.isIPv4(alamat) ? 'ipv4' : null;
  if (!tipe) fatal(`ipKantor berisi alamat tidak valid: ${s}`);
  if (pref !== undefined) daftarIzin.addSubnet(alamat, Number(pref), tipe);
  else daftarIzin.addAddress(alamat, tipe);
}
let ipPublikServer = '';
function ambilTeks(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 8000, headers: { 'User-Agent': 'pnj-piutang-server' } }, (r) => {
      if (r.statusCode !== 200) { r.resume(); return reject(new Error(`HTTP ${r.statusCode}`)); }
      let d = ''; r.setEncoding('utf8');
      r.on('data', (c) => { d += c; if (d.length > 4096) req.destroy(new Error('terlalu panjang')); });
      r.on('end', () => resolve(d));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
async function deteksiIpPublik() {
  const sumber = [
    ['https://cloudflare.com/cdn-cgi/trace', (t) => (t.match(/^ip=(.+)$/m) || [])[1]],
    ['https://api.ipify.org', (t) => t.trim()]
  ];
  for (const [url, ambil] of sumber) {
    try {
      const ip = normalIp(ambil(await ambilTeks(url)) || '');
      if (net.isIP(ip)) {
        if (ip !== ipPublikServer) log('INFO', 'IP publik kantor terdeteksi', { ip });
        ipPublikServer = ip;
        return;
      }
    } catch (e) { log('DEBUG', 'Gagal cek IP publik', { url, error: e.message }); }
  }
  log('WARN', 'IP publik kantor tidak terdeteksi; akses lewat domain bergantung pada ipKantor manual');
}
if (cfg.ipKantor.includes('auto')) { deteksiIpPublik(); setInterval(deteksiIpPublik, 10 * 60000).unref(); }

/**
 * IP asli pengunjung. Header CF-Connecting-IP HANYA dipercaya bila koneksi datang dari
 * mesin ini sendiri (cloudflared berjalan di server yang sama), supaya tidak bisa dipalsukan dari LAN.
 */
function ipPengunjung(req) {
  const soket = normalIp(req.socket.remoteAddress);
  const cf = req.headers['cf-connecting-ip'];
  if (cfg.trustCloudflare && cf && ipLoopback(soket)) {
    const ip = normalIp(Array.isArray(cf) ? cf[0] : cf);
    return { ip: net.isIP(ip) ? ip : '', lewatCloudflare: true };
  }
  return { ip: soket, lewatCloudflare: false };
}
function dariKantor({ ip, lewatCloudflare }) {
  if (!ip) return false;
  if (!lewatCloudflare) return ipLoopback(ip) || (cfg.izinkanLanLangsung && ipPrivat(ip));
  if (ipPublikServer && ip === ipPublikServer) return true;
  return daftarIzin.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');
}

// ---------- header keamanan ----------
const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' data:", "font-src 'self'",
  "connect-src 'self'", "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'", "object-src 'none'",
  "worker-src 'none'", "manifest-src 'self'"
].join('; ');
function headerAman(res, lewatCloudflare) {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (lewatCloudflare) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}
function kirim(res, status, type, body, extra) {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', ...(extra || {}) });
  res.end(body);
}
const kirimJson = (res, status, obj) => kirim(res, status, 'application/json; charset=utf-8', JSON.stringify(obj));
const HALAMAN_TOLAK = `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Akses Ditolak</title></head>
<body><main><h1>Akses Ditolak</h1><p>PNJ Piutang hanya bisa dibuka dari jaringan kantor PT Prosperitas Nusatama Jaya.</p></main></body></html>`;

// ---------- validasi isi POST /api/catat ----------
const teksAman = (v, maks) => (typeof v === 'string' ? v.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maks) : '');
const bulatNonNeg = (v) => Number.isInteger(v) && v >= 0 && v <= 1e9;
const angkaRp = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e15;
function validasi(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'isi bukan objek';
  const f = d.file || {};
  if (typeof f.nama !== 'string' || !f.nama.trim() || f.nama.length > 200) return 'file.nama';
  if (!bulatNonNeg(f.ukuran) || f.ukuran > 15 * 1024 * 1024) return 'file.ukuran';
  if (f.sha256 !== '' && !/^[0-9a-f]{64}$/.test(String(f.sha256))) return 'file.sha256';
  const b = d.batas || {};
  if (!Number.isInteger(b.kuning) || !Number.isInteger(b.merah) || b.kuning < 1 || b.merah > 3650 || b.kuning >= b.merah) return 'batas';
  if (!Array.isArray(d.ringkasan) || d.ringkasan.length > 2000) return 'ringkasan';
  for (const r of d.ringkasan) {
    if (!r || typeof r.sales !== 'string' || r.sales.length > 120) return 'ringkasan.sales';
    for (const k of ['plgMerah', 'plgKuning', 'jumlahPelanggan', 'fakturTelat', 'jumlahFaktur']) if (!bulatNonNeg(r[k])) return `ringkasan.${k}`;
    if (!angkaRp(r.sisaTelat) || !angkaRp(r.sisaTotal)) return 'ringkasan.sisa';
  }
  return null;
}
function bersihkan(d) {
  return {
    file: { nama: teksAman(d.file.nama, 200), ukuran: d.file.ukuran, sha256: d.file.sha256 || '' },
    laporan: { judul: teksAman(d.laporan && d.laporan.judul, 200), periode: teksAman(d.laporan && d.laporan.periode, 200) },
    batas: { kuning: d.batas.kuning, merah: d.batas.merah, inklusif: !!d.batas.inklusif },
    ringkasan: d.ringkasan.map((r) => ({
      sales: teksAman(r.sales, 120), plgMerah: r.plgMerah, plgKuning: r.plgKuning, jumlahPelanggan: r.jumlahPelanggan,
      fakturTelat: r.fakturTelat, jumlahFaktur: r.jumlahFaktur, sisaTelat: r.sisaTelat, sisaTotal: r.sisaTotal
    }))
  };
}

// Ringkas User-Agent jadi nama perangkat yang mudah dibaca.
function perangkat(ua) {
  ua = String(ua || '');
  const os = /Windows NT 10/.test(ua) ? 'Windows 10/11' : /Windows/.test(ua) ? 'Windows' : /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'Lainnya';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser lain';
  return `${br} · ${os}`;
}

// ---------- batas laju ----------
const jejak = new Map();
function lewatBatas(ip) {
  const sekarang = Date.now(), jam = 3600000;
  const arr = (jejak.get(ip) || []).filter((t) => sekarang - t < jam);
  if (arr.length >= cfg.batasCatatPerJam) { jejak.set(ip, arr); return true; }
  arr.push(sekarang); jejak.set(ip, arr);
  return false;
}
setInterval(() => { const s = Date.now(); for (const [ip, a] of jejak) if (!a.some((t) => s - t < 3600000)) jejak.delete(ip); }, 600000).unref();

function bacaBody(req, maks) {
  return new Promise((resolve, reject) => {
    let ukuran = 0; const potong = [];
    req.on('data', (c) => {
      ukuran += c.length;
      if (ukuran > maks) { reject(Object.assign(new Error('terlalu besar'), { status: 413 })); req.destroy(); return; }
      potong.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(potong).toString('utf8')));
    req.on('error', reject);
  });
}

// Tolak permintaan lintas situs (CSRF): Origin harus sama dengan Host.
function asalSama(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin') return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  const pengunjung = ipPengunjung(req);
  headerAman(res, pengunjung.lewatCloudflare);
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return kirim(res, 400, 'text/plain; charset=utf-8', 'Bad request'); }
  const p = url.pathname;

  if (!dariKantor(pengunjung)) {
    log('WARN', 'Akses ditolak (bukan jaringan kantor)', { ip: pengunjung.ip, path: p.slice(0, 100) });
    return kirim(res, 403, 'text/html; charset=utf-8', HALAMAN_TOLAK);
  }
  log('DEBUG', 'Permintaan', { ip: pengunjung.ip, m: req.method, path: p.slice(0, 100) });

  try {
    if (p === '/api/catat') {
      if (req.method !== 'POST') return kirimJson(res, 405, { ok: false, error: 'METHOD' });
      if (!asalSama(req)) { log('WARN', 'Catat ditolak: lintas situs', { ip: pengunjung.ip, origin: req.headers.origin }); return kirimJson(res, 403, { ok: false, error: 'ASAL' }); }
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return kirimJson(res, 415, { ok: false, error: 'JSON' });
      if (lewatBatas(pengunjung.ip)) return kirimJson(res, 429, { ok: false, error: 'TERLALU_SERING' });
      let d;
      try { d = JSON.parse(await bacaBody(req, 512 * 1024)); }
      catch (e) { return kirimJson(res, e.status || 400, { ok: false, error: e.status ? 'TERLALU_BESAR' : 'JSON' }); }
      const salah = validasi(d);
      if (salah) { log('WARN', 'Catat ditolak: isi tidak valid', { ip: pengunjung.ip, salah }); return kirimJson(res, 400, { ok: false, error: 'VALIDASI', field: salah }); }
      const isi = bersihkan(d);
      isi.dari = { ip: pengunjung.ip, perangkat: perangkat(req.headers['user-agent']), ua: teksAman(req.headers['user-agent'], 300), lewat: pengunjung.lewatCloudflare ? 'domain' : 'LAN' };
      const waktu = new Date().toISOString();
      const id = S.simpan(db, kunci, waktu, isi);
      log('INFO', 'Import tercatat', { id, ip: pengunjung.ip, sales: isi.ringkasan.length });
      return kirimJson(res, 201, { ok: true, id });
    }
    if (p === '/api/health') return kirimJson(res, 200, { ok: true });
    if (p.startsWith('/api/')) return kirimJson(res, 404, { ok: false, error: 'TIDAK_ADA' });

    if (req.method !== 'GET' && req.method !== 'HEAD') return kirim(res, 405, 'text/plain; charset=utf-8', 'Method not allowed', { Allow: 'GET, HEAD' });
    const f = FILES.get(p === '/' ? '/index.html' : p);
    if (!f) return kirim(res, 404, 'text/plain; charset=utf-8', 'Tidak ditemukan');
    const cache = f.type.startsWith('text/html') ? 'no-cache' : 'public, max-age=3600';
    if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, { ETag: f.etag, 'Cache-Control': cache }); return res.end(); }
    res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': f.isi.length, ETag: f.etag, 'Cache-Control': cache });
    return res.end(req.method === 'HEAD' ? undefined : f.isi);
  } catch (e) {
    log('ERROR', 'Kesalahan server', { error: e.message, path: p.slice(0, 100) });
    if (!res.headersSent) kirimJson(res, 500, { ok: false, error: 'SERVER' });
    else res.destroy();
  }
});
server.requestTimeout = 20000;
server.headersTimeout = 10000;
server.keepAliveTimeout = 5000;
server.maxHeadersCount = 60;

server.on('error', (e) => fatal(e.code === 'EADDRINUSE' ? `Port ${cfg.port} sudah dipakai program lain.` : e.message));
server.listen(cfg.port, cfg.host, () => {
  log('INFO', `PNJ Piutang berjalan di http://${cfg.host}:${cfg.port}`, { dataDir: cfg.dataDir, idKunci: S.idKunci(kunci) });
});
function tutup() { log('INFO', 'Server berhenti'); server.close(() => { try { db.close(); } catch { /* sudah tertutup */ } process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); }
process.on('SIGINT', tutup);
process.on('SIGTERM', tutup);
