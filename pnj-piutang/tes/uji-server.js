// Jalankan: node tes/uji-server.js   (menyalakan server sementara di port acak, data di folder temp)
'use strict';
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pnj-piutang-'));
const port = 20000 + Math.floor(Math.random() * 20000);
const cfgFile = path.join(tmp, 'config.json');
fs.writeFileSync(cfgFile, JSON.stringify({ host: '127.0.0.1', port, dataDir: path.join(tmp, 'Data'), ipKantor: ['203.0.113.0/29'], batasCatatPerJam: 5 }));
const BASE = `http://127.0.0.1:${port}`;

const ISI = {
  file: { nama: 'laporan.xls', ukuran: 1234, sha256: 'a'.repeat(64) },
  laporan: { judul: 'Laporan Sisa Piutang (Aging) Per Nama Sales', periode: 'Hingga tanggal : 17 Desember 2026' },
  batas: { kuning: 20, merah: 30, inklusif: false },
  ringkasan: [{ sales: 'SALES A', plgMerah: 2, plgKuning: 0, jumlahPelanggan: 3, fakturTelat: 2, jumlahFaktur: 4, sisaTelat: 5865727, sisaTotal: 7531006 }]
};
const post = (body, headers = {}) => fetch(`${BASE}/api/catat`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

let lulus = 0;
async function uji(nama, fn) {
  try { await fn(); lulus++; console.log(`  ok  ${nama}`); }
  catch (e) { console.error(`  GAGAL  ${nama}\n${e.stack}`); process.exitCode = 1; }
}

(async () => {
  const srv = spawn(process.execPath, [path.join(SERVER, 'server.js'), '--config', cfgFile], { stdio: ['ignore', 'pipe', 'pipe'] });
  let keluaran = '';
  srv.stdout.on('data', (d) => { keluaran += d; });
  srv.stderr.on('data', (d) => { keluaran += d; });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* belum siap */ } await new Promise((r) => setTimeout(r, 100)); }

  try {
    await uji('halaman utama + header keamanan', async () => {
      const r = await fetch(`${BASE}/`);
      assert.equal(r.status, 200);
      assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
      assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(r.headers.get('x-frame-options'), 'DENY');
      assert.match(await r.text(), /PNJ Piutang/);
    });
    await uji('path traversal dan file di luar daftar ditolak', async () => {
      for (const p of ['/../server/config.json', '/%2e%2e/server/server.js', '/..%2fserver%2fserver.js', '/README.md', '/server.js']) {
        const r = await fetch(`${BASE}${p}`);
        assert.equal(r.status, 404, p);
      }
    });
    await uji('IP luar kantor lewat Cloudflare ditolak 403', async () => {
      const r = await fetch(`${BASE}/`, { headers: { 'CF-Connecting-IP': '198.51.100.7' } });
      assert.equal(r.status, 403);
      assert.match(await r.text(), /jaringan kantor/);
      const r2 = await post(ISI, { 'CF-Connecting-IP': '198.51.100.7' });
      assert.equal(r2.status, 403);
    });
    await uji('IP kantor (CIDR) lewat Cloudflare diizinkan + HSTS', async () => {
      const r = await fetch(`${BASE}/`, { headers: { 'CF-Connecting-IP': '203.0.113.5' } });
      assert.equal(r.status, 200);
      assert.match(r.headers.get('strict-transport-security') || '', /max-age/);
    });
    await uji('catat ringkasan berhasil', async () => {
      const r = await post(ISI, { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0' });
      assert.equal(r.status, 201);
      assert.equal((await r.json()).ok, true);
    });
    await uji('catat dari situs lain (CSRF) ditolak', async () => {
      assert.equal((await post(ISI, { Origin: 'https://jahat.example' })).status, 403);
      assert.equal((await post(ISI, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    });
    await uji('isi tidak valid / bukan JSON / terlalu besar ditolak', async () => {
      assert.equal((await post({ ...ISI, batas: { kuning: 30, merah: 20 } })).status, 400);
      assert.equal((await post({ ...ISI, ringkasan: [{ sales: 'X', plgMerah: -1 }] })).status, 400);
      assert.equal((await post('{bukan json')).status, 400);
      assert.equal((await fetch(`${BASE}/api/catat`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
      const besar = await post({ ...ISI, x: 'a'.repeat(600 * 1024) }).catch(() => ({ status: 413 }));
      assert.equal(besar.status, 413);
      assert.equal((await fetch(`${BASE}/api/catat`)).status, 405);
    });
    await uji('tidak ada endpoint untuk membaca riwayat', async () => {
      for (const p of ['/api/riwayat', '/api/log', '/api/catat?id=1']) {
        const r = await fetch(`${BASE}${p}`);
        assert.ok([404, 405].includes(r.status), p);
      }
    });
    await uji('batas laju per IP', async () => {
      let terakhir;
      for (let i = 0; i < 6; i++) terakhir = await post(ISI);
      assert.equal(terakhir.status, 429);
    });
    await uji('database terenkripsi: nama sales tidak terbaca di file .db', async () => {
      const db = fs.readFileSync(path.join(tmp, 'Data', 'pnj-piutang.db'));
      const wal = fs.existsSync(path.join(tmp, 'Data', 'pnj-piutang.db-wal')) ? fs.readFileSync(path.join(tmp, 'Data', 'pnj-piutang.db-wal')) : Buffer.alloc(0);
      const semua = Buffer.concat([db, wal]).toString('latin1');
      assert.ok(!semua.includes('SALES A'));
      assert.ok(!semua.includes('laporan.xls'));
    });
  } finally {
    srv.kill('SIGTERM');
    await new Promise((r) => srv.on('exit', r));
  }

  await uji('riwayat.js membaca dan memverifikasi', async () => {
    const out = execFileSync(process.execPath, [path.join(SERVER, 'riwayat.js'), '--config', cfgFile, '--id', '1'], { encoding: 'utf8' });
    assert.match(out, /SALES A/);
    assert.match(out, /5\.865\.727/);
    const v = execFileSync(process.execPath, [path.join(SERVER, 'riwayat.js'), '--config', cfgFile, '--verifikasi'], { encoding: 'utf8' });
    assert.match(v, /Rusak\/diubah: 0/);
    const csv = path.join(tmp, 'r.csv');
    execFileSync(process.execPath, [path.join(SERVER, 'riwayat.js'), '--config', cfgFile, '--csv', csv]);
    assert.match(fs.readFileSync(csv, 'utf8'), /SALES A;2;0;3;2;4;5865727;7531006/);
  });
  await uji('kunci salah tidak bisa membaca riwayat', async () => {
    const cfg2 = path.join(tmp, 'config2.json');
    const kunciLain = path.join(tmp, 'lain.key');
    fs.writeFileSync(kunciLain, require('node:crypto').randomBytes(32).toString('base64'));
    fs.writeFileSync(cfg2, JSON.stringify({ port, dataDir: path.join(tmp, 'Data'), fileKunci: kunciLain }));
    let out = '';
    try { execFileSync(process.execPath, [path.join(SERVER, 'riwayat.js'), '--config', cfg2, '--verifikasi'], { encoding: 'utf8' }); }
    catch (e) { out = e.stdout; }
    assert.match(out, /RUSAK: kunci berbeda/);
  });

  fs.rmSync(tmp, { recursive: true, force: true });
  if (process.exitCode) console.error('\nLog server:\n' + keluaran);
  console.log(`\n${lulus} uji lulus${process.exitCode ? ', ADA YANG GAGAL' : ''}.`);
})();
