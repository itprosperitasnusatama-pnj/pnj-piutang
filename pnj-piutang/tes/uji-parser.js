// Jalankan: node tes/uji-parser.js
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const XLSX = require(path.join(__dirname, '..', 'web', 'vendor', 'xlsx.full.min.js'));
const P = require(path.join(__dirname, '..', 'web', 'parser.js'));
const { contohPerSales } = require('./contoh-data');

let lulus = 0;
function uji(nama, fn) {
  try { fn(); lulus++; console.log(`  ok  ${nama}`); }
  catch (e) { console.error(`  GAGAL  ${nama}\n${e.stack}`); process.exitCode = 1; }
}

// Lewatkan data contoh lewat file .xls sungguhan (BIFF8), sama seperti di browser.
function lewatFile(aoa, bookType) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), '282 Laporan Sisa Piutang');
  const buf = XLSX.write(wb, { type: 'buffer', bookType });
  const wb2 = XLSX.read(buf, { type: 'buffer', cellFormula: false, cellHTML: false });
  return XLSX.utils.sheet_to_json(wb2.Sheets[wb2.SheetNames[0]], { header: 1, raw: true, defval: null });
}

const BATAS = { kuning: 20, merah: 30, inklusif: false };

for (const tipe of ['biff8', 'xlsx']) {
  const hasil = P.bacaBaris(lewatFile(contohPerSales(), tipe));
  const r = P.ringkas(hasil.faktur, BATAS);
  const A = r.baris.find((b) => b.sales === 'SALES A');
  const B = r.baris.find((b) => b.sales === 'SALES B 0812');

  uji(`[${tipe}] format Per Nama Sales dikenali`, () => {
    assert.equal(hasil.info.perSales, true);
    assert.match(hasil.info.periode, /17 Desember 2026/);
    assert.equal(hasil.faktur.length, 11);
    assert.deepEqual(hasil.peringatan, []);
  });
  uji(`[${tipe}] SALES A = kasus uji (2 plg > 30 hari, SISA telat 5.865.727)`, () => {
    assert.equal(A.plgMerah, 2);
    assert.equal(A.plgKuning, 0);
    assert.equal(A.fakturTelat, 2);
    assert.equal(A.sisaTelat, 5865727);
    assert.equal(A.sisaTotal, 7531006);
    assert.equal(A.jumlahPelanggan, 3);
  });
  uji(`[${tipe}] pelanggan diteruskan ke baris tanpa nama`, () => {
    const f = A.faktur.find((x) => x.nomor === '32529');
    assert.equal(f.pelanggan, '9-SALON MELATI');
    assert.equal(f.status, 'aman');
    assert.equal(A.faktur.find((x) => x.nomor === '30288').status, 'belum');
  });
  uji(`[${tipe}] pelanggan dihitung sekali, di kategori faktur paling lama`, () => {
    assert.equal(B.plgMerah, 1);   // TOTAL JAYA MART (63 hari), bukan juga di kuning
    assert.equal(B.plgKuning, 2);  // WARUNG KENANGA (27), pelanggan ber-tanda "=" (21)
    assert.equal(B.fakturTelat, 5);
    assert.equal(B.sisaTelat, 2652120);
    assert.equal(B.sisaTotal, 3583720);
  });
  uji(`[${tipe}] nama pelanggan berisi "TOTAL" tidak dianggap baris total`, () => {
    assert.ok(B.faktur.some((x) => x.pelanggan === '1-TOTAL JAYA MART'));
  });
  uji(`[${tipe}] total semua sales`, () => {
    assert.equal(r.total.salesTelat, 2);
    assert.equal(r.total.plgMerah, 3);
    assert.equal(r.total.sisaTotal, 11114726);
    assert.equal(r.baris[0].sales, 'SALES A');
  });
  uji(`[${tipe}] mode inklusif: tepat 30 hari jadi merah`, () => {
    const ri = P.ringkas(hasil.faktur, { ...BATAS, inklusif: true });
    const Bi = ri.baris.find((b) => b.sales === 'SALES B 0812');
    assert.equal(Bi.faktur.find((x) => x.nomor === '29480').status, 'merah');
  });
}

uji('format Per MU (tanpa sales) masuk satu grup', () => {
  const aoa = contohPerSales().filter((r) => !(r[1] && !r[0] && !r[4]));
  aoa[4] = [...aoa[4]]; aoa[4][0] = 'Laporan Sisa Piutang (Aging) Per MU';
  const h = P.bacaBaris(aoa);
  assert.equal(h.info.perSales, false);
  assert.ok(h.faktur.every((f) => f.sales === P.TANPA_SALES));
});
uji('file tanpa kolom NOMOR/Hari/SISA ditolak dengan pesan jelas', () => {
  assert.throws(() => P.bacaBaris([['a', 'b'], [1, 2]]), /NOMOR, Hari dan SISA/);
  assert.throws(() => P.bacaBaris([]), /kosong/);
});
uji('ambang tidak valid ditolak', () => {
  assert.throws(() => P.ringkas([], { kuning: 30, merah: 20 }), /Ambang/);
  assert.throws(() => P.ringkas([], { kuning: 1.5, merah: 20 }), /Ambang/);
  assert.throws(() => P.ringkas([], { kuning: 0, merah: 20 }), /Ambang/);
});
uji('amanExcel menetralkan rumus', () => {
  assert.equal(P.amanExcel('=HYPERLINK("x")'), '\'=HYPERLINK("x")');
  assert.equal(P.amanExcel('+62812'), '\'+62812');
  assert.equal(P.amanExcel('@SUM(A1)'), '\'@SUM(A1)');
  assert.equal(P.amanExcel('TOKO'), 'TOKO');
  assert.equal(P.amanExcel(-5), -5);
});
uji('angka format Indonesia', () => {
  assert.equal(P.angka('1.234.567'), 1234567);
  assert.equal(P.angka('-476.000'), -476000);
  assert.equal(P.angka('1.234,50'), 1234.5);
  assert.equal(P.angka('IDR'), null);
  assert.equal(P.tanggal(46027), '2026-01-05');
  assert.equal(P.tanggal('7/3/2026'), '2026-03-07');
});

console.log(`\n${lulus} uji lulus${process.exitCode ? ', ADA YANG GAGAL' : ''}.`);
