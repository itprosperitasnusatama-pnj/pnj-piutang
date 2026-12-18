// Data CONTOH (nama palsu) yang meniru layout "282 Laporan Sisa Piutang (Aging) Per Nama Sales".
// Angka sales "SALES A" sengaja sama dengan kasus uji asli: 2 pelanggan > 30 hari,
// SISA telat 5.865.727, total SISA 7.531.006. Jangan pernah menaruh file data asli di repo.
'use strict';

const kosong = () => Array(17).fill(null);
function baris(isi) { const r = kosong(); for (const [k, v] of Object.entries(isi)) r[Number(k)] = v; return r; }
// kolom: 0 A pelanggan, 1 B sales, 3 D jenis, 4 E NOMOR, 5 F TANGGAL, 6 G KRD, 7 H Hari, 15 P SISA
const f = (plg, jenis, nomor, tgl, krd, hari, sisa) => baris({ 0: plg, 3: jenis, 4: nomor, 5: tgl, 6: krd, 7: hari, 15: sisa });
const total = (label, sisa) => baris({ 3: label, 7: 'IDR', 15: sisa });

function contohPerSales() {
  return [
    kosong(), kosong(),
    baris({ 0: 'PT. CONTOH NUSANTARA' }),
    kosong(),
    baris({ 0: 'Laporan Sisa Piutang (Aging) Per Nama Sales' }),
    baris({ 14: 'CR, RTC, DN, CN, INV' }),
    kosong(),
    baris({ 0: 'Hingga tanggal : 17 Desember 2026', 14: 'Page -1 of 1' }),
    baris({ 9: 'LEWAT ??? HARI' }),
    baris({ 4: 'NOMOR', 5: 'TANGGAL', 6: 'KRD', 7: 'Hari', 8: 'blm', 9: 30, 10: 60, 11: 90, 12: 120, 13: 150, 14: 180, 15: 'SISA' }),
    baris({ 1: 'SALES A' }),
    kosong(),
    f('8-TOKO MAWAR-BC', 'CR', '05604', '07/03/2026', 0, 285, 4196938),
    f('9-SALON MELATI', 'CR', '28379', '05/11/2026', 0, 42, 1668789),
    f(null, 'CR', '32529', '15/12/2026', 0, 2, 1048059),
    f('1-KEDAI ANGGREK', 'CR', '30288', '25/11/2026', 30, -8, 617220),
    kosong(),
    total('T O T A L (2)', 7531006),
    kosong(),
    total('T O T A L', 7531006),
    baris({ 1: 'SALES B 0812' }),
    kosong(),
    f('1-TOTAL JAYA MART', 'CR', '31246', '03/12/2026', 0, 14, 1407600),
    f(null, 'CR', '26143', '15/10/2026', 0, 63, 476000),       // pelanggan sama: masuk merah saja
    f(null, 'CR', '29480', '17/11/2026', 0, 30, 636120),
    f('2-WARUNG KENANGA', 'CR', '29810', '20/11/2026', 0, 27, 900000),
    f(null, 'CR', '29945', '21/11/2026', 0, 26, 540000),
    f(null, 'RTC', '04230', '17/12/2026', 0, 0, -476000),
    f('=HYPERLINK("http://contoh")', 'CR', '31380', '04/12/2026', 0, 21, 100000),
    total('T O T A L', 3583720),
    baris({ 3: 'G R A N D   T O T A L', 7: 'IDR', 15: 11114726 }),
    kosong(),
    baris({ 0: 'Printed: Jum, 18 Des 2026 09:58:01' })
  ];
}

module.exports = { contohPerSales };
