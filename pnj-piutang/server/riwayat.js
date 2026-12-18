/*
 * Membaca riwayat import PNJ Piutang di server (terminal). Tidak ada versi web-nya.
 *
 *   node riwayat.js                              daftar semua import
 *   node riwayat.js --dari 2026-12-01 --sampai 2026-12-31
 *   node riwayat.js --id 12                      ringkasan per sales untuk import #12
 *   node riwayat.js --sales ahmadi               hanya import yang memuat sales ini (+ angkanya)
 *   node riwayat.js --csv riwayat.csv            simpan ke CSV (dibuka di Excel)
 *   node riwayat.js --verifikasi                 cek semua baris bisa didekripsi & tidak ada yang hilang
 *
 * Opsi lain: --config <file.json>, --verbose
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const S = require('./penyimpanan');

const argv = process.argv.slice(2);
const ada = (n) => argv.includes(n);
const nilai = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
if (ada('--help') || ada('-h')) {
  console.log([
    'Pemakaian: node riwayat.js [opsi]',
    '  --dari YYYY-MM-DD      mulai tanggal (WIB)',
    '  --sampai YYYY-MM-DD    sampai tanggal (WIB, termasuk hari itu)',
    '  --id <ID>              ringkasan per sales untuk satu import',
    '  --sales <teks>         hanya import yang memuat sales ini',
    '  --csv <file.csv>       simpan hasil ke CSV (pemisah ;, dibuka di Excel)',
    '  --verifikasi           cek semua catatan utuh dan tidak ada yang dihapus',
    '  --config <file.json>   default: config.json di folder ini',
    '  --verbose              info tambahan'
  ].join('\n'));
  process.exit(0);
}
const VERBOSE = ada('--verbose') || ada('--debug');
const galat = (m) => { console.error(`[GAGAL] ${m}`); process.exit(2); };

let cfg;
try { cfg = S.bacaConfig(path.resolve(nilai('--config') || path.join(__dirname, 'config.json'))); } catch (e) { galat(e.message); }

// Tanggal lokal (WIB) -> batas ISO UTC
function batasTanggal(s, akhir) {
  if (!s) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) galat(`Tanggal harus YYYY-MM-DD: ${s}`);
  const d = new Date(`${s}T00:00:00+07:00`);
  if (isNaN(d)) galat(`Tanggal tidak valid: ${s}`);
  if (akhir) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}
const dari = batasTanggal(nilai('--dari'), false);
const sampai = batasTanggal(nilai('--sampai'), true);
const idCari = nilai('--id') !== undefined ? Number(nilai('--id')) : null;
if (idCari !== null && !Number.isInteger(idCari)) galat('--id harus angka');
const salesCari = (nilai('--sales') || '').toLowerCase();
const fileCsv = nilai('--csv');

let kunci, db;
try {
  kunci = S.muatKunci(cfg.fileKunci, false).kunci;
  ({ db } = S.bukaDb(cfg, { bacaSaja: true }));
} catch (e) { galat(e.message); }
if (VERBOSE) console.error(`[DEBUG] database ${path.join(cfg.dataDir, 'pnj-piutang.db')}, id kunci ${S.idKunci(kunci)}`);

const waktuLokal = (iso) => new Intl.DateTimeFormat('id-ID', {
  timeZone: cfg.zonaWaktu, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit'
}).format(new Date(iso)).replace(/\./g, ':');
const rp = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(n);

// ---------- verifikasi ----------
if (ada('--verifikasi')) {
  let jumlah = 0, rusak = 0, hilang = [], sebelum = 0;
  for (const r of S.baca(db, kunci, {})) {
    jumlah++;
    for (let i = sebelum + 1; i < r.id; i++) hilang.push(i);
    sebelum = r.id;
    if (r.rusak) { rusak++; console.log(`  #${r.id} ${waktuLokal(r.waktu)}  RUSAK: ${r.rusak}`); }
  }
  console.log(`\n${jumlah} catatan diperiksa. Rusak/diubah: ${rusak}. Nomor yang hilang (dihapus): ${hilang.length ? hilang.join(', ') : 'tidak ada'}.`);
  process.exit(rusak || hilang.length ? 1 : 0);
}

// ---------- ambil data ----------
const hasil = [];
for (const r of S.baca(db, kunci, { dari, sampai })) {
  if (idCari !== null && r.id !== idCari) continue;
  if (r.rusak) { hasil.push(r); continue; }
  if (salesCari && !r.isi.ringkasan.some((s) => s.sales.toLowerCase().includes(salesCari))) continue;
  hasil.push(r);
}
if (!hasil.length) { console.log('Tidak ada catatan yang cocok.'); process.exit(0); }

// ---------- CSV ----------
const sel = (v) => {
  let s = v === undefined || v === null ? '' : String(v);
  if (/^[=+\-@\t\r|]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;   // cegah formula injection di Excel
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
if (fileCsv) {
  const baris = [['ID', 'Waktu (WIB)', 'File', 'SHA-256', 'Periode', 'Batas kuning', 'Batas merah', 'Dari IP', 'Perangkat', 'Lewat',
    'Sales', 'Plg merah', 'Plg kuning', 'Jumlah pelanggan', 'Faktur telat', 'Jumlah faktur', 'SISA telat', 'SISA total']];
  for (const r of hasil) {
    if (r.rusak) { baris.push([r.id, waktuLokal(r.waktu), `RUSAK: ${r.rusak}`]); continue; }
    const i = r.isi;
    for (const s of i.ringkasan) {
      if (salesCari && !s.sales.toLowerCase().includes(salesCari)) continue;
      baris.push([r.id, waktuLokal(r.waktu), i.file.nama, i.file.sha256, i.laporan.periode, i.batas.kuning, i.batas.merah,
        i.dari.ip, i.dari.perangkat, i.dari.lewat, s.sales, s.plgMerah, s.plgKuning, s.jumlahPelanggan, s.fakturTelat, s.jumlahFaktur, s.sisaTelat, s.sisaTotal]);
    }
  }
  const out = path.resolve(fileCsv);
  try { fs.writeFileSync(out, '\uFEFF' + baris.map((b) => b.map(sel).join(';')).join('\r\n') + '\r\n', { flag: 'wx' }); }
  catch (e) { galat(e.code === 'EEXIST' ? `File sudah ada, pakai nama lain: ${out}` : e.message); }
  console.log(`${baris.length - 1} baris disimpan ke ${out}`);
  process.exit(0);
}

// ---------- tampilan terminal ----------
if (idCari !== null || salesCari) {
  for (const r of hasil) {
    if (r.rusak) { console.log(`#${r.id}  ${waktuLokal(r.waktu)}  RUSAK: ${r.rusak}\n`); continue; }
    const i = r.isi;
    console.log(`#${r.id}  ${waktuLokal(r.waktu)} WIB  ${i.file.nama}`);
    console.log(`     ${i.laporan.periode || '-'} · batas ${i.batas.kuning}/${i.batas.merah}${i.batas.inklusif ? ' (≥)' : ''} · ${i.dari.ip} · ${i.dari.perangkat} · lewat ${i.dari.lewat}`);
    console.log(`     SHA-256 ${i.file.sha256 || '-'}`);
    const daftar = i.ringkasan.filter((s) => !salesCari || s.sales.toLowerCase().includes(salesCari));
    console.table(daftar.map((s) => ({ Sales: s.sales, 'Plg merah': s.plgMerah, 'Plg kuning': s.plgKuning, 'Faktur telat': s.fakturTelat, 'SISA telat': rp(s.sisaTelat), 'SISA total': rp(s.sisaTotal) })));
  }
} else {
  console.table(hasil.map((r) => r.rusak
    ? { ID: r.id, 'Waktu (WIB)': waktuLokal(r.waktu), File: `RUSAK: ${r.rusak}` }
    : {
        ID: r.id, 'Waktu (WIB)': waktuLokal(r.waktu), File: r.isi.file.nama.slice(0, 45), Dari: `${r.isi.dari.ip} (${r.isi.dari.perangkat})`,
        'Sales telat': r.isi.ringkasan.filter((s) => s.plgMerah + s.plgKuning > 0).length,
        'Plg merah': r.isi.ringkasan.reduce((t, s) => t + s.plgMerah, 0),
        'SISA telat': rp(r.isi.ringkasan.reduce((t, s) => t + s.sisaTelat, 0))
      }));
  console.log('Detail satu import: node riwayat.js --id <ID>');
}
db.close();
