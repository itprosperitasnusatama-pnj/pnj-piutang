/*
 * PNJ Piutang - parser laporan "282 Laporan Sisa Piutang (Aging)".
 * Murni logika (tanpa DOM), dipakai di browser dan di tes Node.
 *
 * Mendukung dua format export sistem:
 *   - Per Nama Sales : baris grup sales (nama di kolom B), pelanggan di kolom A
 *                      hanya pada faktur pertama, baris TOTAL ber-"IDR" di kolom Hari.
 *   - Per MU         : tanpa grup sales; semua faktur masuk "(Tanpa sales)".
 * Kolom dicari dari judul (NOMOR, Hari, SISA, ...), bukan posisi tetap.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PiutangParser = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TANPA_SALES = '(Tanpa sales)';
  const MAKS_BARIS = 200000;
  const RE_TOTAL = /^t\s?o\s?t\s?a\s?l(\s*\(\d+\))?\s*:?$/i;   // "TOTAL", "T O T A L (2)"

  const teks = (v) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());
  const norm = (v) => teks(v).toLowerCase();

  function angka(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const s = teks(v);
    if (!s) return null;
    // "1.234.567" / "-476.000" / "1.234,50" (format Indonesia) atau "1234.5"
    let t = s.replace(/[^\d,.\-]/g, '');
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d+,\d+$/.test(t)) t = t.replace(',', '.');
    const n = Number(t);
    return t && Number.isFinite(n) ? n : null;
  }

  // Serial Excel (1900 date system) -> "YYYY-MM-DD"; teks "dd/mm/yyyy" juga diterima.
  function tanggal(v) {
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      const d = new Date(Math.round((v - 25569) * 86400000));
      return d.toISOString().slice(0, 10);
    }
    if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
    const m = teks(v).match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return teks(v);
  }

  // Cari baris judul: harus ada NOMOR, Hari dan SISA.
  function cariJudul(baris) {
    const batas = Math.min(baris.length, 60);
    for (let i = 0; i < batas; i++) {
      const r = baris[i] || [];
      const kol = {};
      r.forEach((sel, j) => {
        const n = norm(sel);
        if (n === 'nomor' && kol.nomor === undefined) kol.nomor = j;
        else if (n === 'tanggal' && kol.tanggal === undefined) kol.tanggal = j;
        else if (n === 'hari' && kol.hari === undefined) kol.hari = j;
        else if (n === 'sisa' && kol.sisa === undefined) kol.sisa = j;
        else if (n === 'krd' && kol.krd === undefined) kol.krd = j;
      });
      if (kol.nomor !== undefined && kol.hari !== undefined && kol.sisa !== undefined) {
        // kolom jenis dokumen (CR/INV/RTC) = kolom tepat sebelum NOMOR
        kol.jenis = kol.nomor > 0 ? kol.nomor - 1 : undefined;
        return { indeks: i, kol };
      }
    }
    return null;
  }

  function infoLaporan(baris, sampai) {
    let judul = '', periode = '';
    for (let i = 0; i < sampai; i++) {
      for (const sel of baris[i] || []) {
        const t = teks(sel);
        if (!judul && /laporan sisa piutang/i.test(t)) judul = t;
        if (!periode && /^hingga\s/i.test(t)) periode = t;
      }
    }
    return { judul, periode, perSales: /per\s+nama\s+sales/i.test(judul) };
  }

  /**
   * baris: array of array (hasil XLSX.utils.sheet_to_json(ws, {header:1, raw:true, defval:null}))
   * Hasil: { info, faktur:[{sales, pelanggan, jenis, nomor, tanggal, hari, sisa}], peringatan:[] }
   */
  function bacaBaris(baris) {
    if (!Array.isArray(baris) || !baris.length) throw new Error('File kosong atau tidak bisa dibaca.');
    if (baris.length > MAKS_BARIS) throw new Error(`File terlalu besar (lebih dari ${MAKS_BARIS.toLocaleString('id-ID')} baris).`);
    const j = cariJudul(baris);
    if (!j) throw new Error('Kolom NOMOR, Hari dan SISA tidak ditemukan. Pastikan file adalah laporan 282 Sisa Piutang (Aging) dari sistem.');
    const { kol } = j;
    const info = infoLaporan(baris, j.indeks);
    const faktur = [];
    const peringatan = [];
    let sales = TANPA_SALES;
    let pelanggan = '';

    for (let i = j.indeks + 1; i < baris.length; i++) {
      const r = baris[i] || [];
      const a = teks(r[0]);
      const b = teks(r[1]);
      const nomor = teks(r[kol.nomor]);
      const hariMentah = r[kol.hari];
      const hari = angka(hariMentah);
      const gabung = r.map(teks).join(' ');

      if (norm(hariMentah) === 'idr' || r.some((sel) => RE_TOTAL.test(teks(sel)))) continue;   // baris TOTAL
      if (!gabung.trim()) continue;                                              // baris kosong

      if (!nomor && hari === null) {
        // baris grup: nama sales di kolom B (format Per Nama Sales)
        if (b && !a) { sales = b; pelanggan = ''; }
        else if (a && !b) { pelanggan = a; }
        continue;
      }
      if (a) pelanggan = a;
      if (hari === null) { peringatan.push(`Baris ${i + 1}: kolom Hari bukan angka, dilewati.`); continue; }
      const sisa = angka(r[kol.sisa]);
      if (sisa === null) { peringatan.push(`Baris ${i + 1}: kolom SISA bukan angka, dilewati.`); continue; }
      faktur.push({
        baris: i + 1,
        sales,
        pelanggan: pelanggan || '(Tanpa nama pelanggan)',
        jenis: kol.jenis !== undefined ? teks(r[kol.jenis]) : '',
        nomor,
        tanggal: kol.tanggal !== undefined ? tanggal(r[kol.tanggal]) : '',
        hari,
        sisa
      });
    }
    if (!faktur.length) throw new Error('Tidak ada baris faktur yang terbaca di bawah judul kolom.');
    return { info, faktur, peringatan };
  }

  /** status satu faktur menurut ambang. batas = {kuning:20, merah:30, inklusif:false} */
  function status(hari, batas) {
    const lewat = (h, b) => (batas.inklusif ? h >= b : h > b);
    if (lewat(hari, batas.merah)) return 'merah';
    if (lewat(hari, batas.kuning)) return 'kuning';
    if (hari < 0) return 'belum';
    return 'aman';
  }

  function cekBatas(batas) {
    const k = Number(batas && batas.kuning), m = Number(batas && batas.merah);
    if (!Number.isInteger(k) || !Number.isInteger(m) || k < 1 || m > 3650 || k >= m) {
      throw new Error('Ambang tidak valid: batas kuning dan merah harus bilangan bulat, 1-3650, dan kuning lebih kecil dari merah.');
    }
    return { kuning: k, merah: m, inklusif: !!(batas && batas.inklusif) };
  }

  /**
   * Ringkasan per sales. Satu pelanggan dihitung sekali per sales,
   * masuk ke kategori faktur paling lamanya.
   */
  function ringkas(faktur, batasMasuk) {
    const batas = cekBatas(batasMasuk);
    const peta = new Map();
    for (const f of faktur) {
      if (!peta.has(f.sales)) peta.set(f.sales, { sales: f.sales, pelanggan: new Map(), faktur: [] });
      const g = peta.get(f.sales);
      const st = status(f.hari, batas);
      g.faktur.push({ ...f, status: st });
      const lama = g.pelanggan.get(f.pelanggan);
      if (lama === undefined || f.hari > lama) g.pelanggan.set(f.pelanggan, f.hari);
    }
    const baris = [];
    for (const g of peta.values()) {
      let plgMerah = 0, plgKuning = 0;
      for (const h of g.pelanggan.values()) {
        const st = status(h, batas);
        if (st === 'merah') plgMerah++;
        else if (st === 'kuning') plgKuning++;
      }
      let fakturTelat = 0, sisaTelat = 0, sisaTotal = 0;
      for (const f of g.faktur) {
        sisaTotal += f.sisa;
        if (f.status === 'merah' || f.status === 'kuning') { fakturTelat++; sisaTelat += f.sisa; }
      }
      // pelanggan dengan faktur paling lama di atas; faktur dalam satu pelanggan dari yang paling lama
      const maks = (f) => g.pelanggan.get(f.pelanggan);
      g.faktur.sort((x, y) => maks(y) - maks(x) || (x.pelanggan === y.pelanggan ? y.hari - x.hari : x.pelanggan.localeCompare(y.pelanggan, 'id')));
      baris.push({
        sales: g.sales,
        plgMerah, plgKuning,
        plgTelat: plgMerah + plgKuning,
        jumlahPelanggan: g.pelanggan.size,
        fakturTelat,
        jumlahFaktur: g.faktur.length,
        sisaTelat: bulat(sisaTelat),
        sisaTotal: bulat(sisaTotal),
        faktur: g.faktur
      });
    }
    baris.sort((x, y) => y.plgMerah - x.plgMerah || y.plgTelat - x.plgTelat || y.sisaTelat - x.sisaTelat || x.sales.localeCompare(y.sales, 'id'));
    const total = baris.reduce((t, r) => {
      t.plgMerah += r.plgMerah; t.plgKuning += r.plgKuning; t.plgTelat += r.plgTelat;
      t.fakturTelat += r.fakturTelat; t.sisaTelat += r.sisaTelat; t.sisaTotal += r.sisaTotal;
      if (r.plgTelat > 0) t.salesTelat++;
      return t;
    }, { salesTelat: 0, plgMerah: 0, plgKuning: 0, plgTelat: 0, fakturTelat: 0, sisaTelat: 0, sisaTotal: 0 });
    total.sisaTelat = bulat(total.sisaTelat);
    total.sisaTotal = bulat(total.sisaTotal);
    return { batas, baris, total };
  }

  const bulat = (n) => Math.round(n * 100) / 100;

  /** Nama sales tanpa nomor HP, huruf besar: "LIDIA - 0812-6657-2880" -> "LIDIA". */
  function namaSales(s) {
    return teks(s).replace(/[\s-]*\+?\d[\d\s-]{7,}\d$/, '').replace(/[\s-]+$/, '').toUpperCase();
  }

  /**
   * Saring faktur menurut kelompok sales (lihat kelompok.js).
   * Hasil: faktur yang cocok, sales file yang ikut, dan nama kelompok yang tidak ada di file.
   * Pencocokan nama utuh (bukan sebagian), jadi "WIDA" tidak ikut menarik "MAKUKU-WIDA".
   */
  function saringKelompok(faktur, kelompok) {
    if (!kelompok || !Array.isArray(kelompok.sales)) throw new Error('Kelompok sales tidak valid.');
    const peta = new Map();   // ejaan -> nama tampil
    for (const s of kelompok.sales) {
      for (const c of s.cocok || []) peta.set(namaSales(c), s.nama);
    }
    const ketemu = new Map(); // nama tampil -> Set nama sales di file
    const hasil = [];
    for (const f of faktur) {
      const nama = peta.get(namaSales(f.sales));
      if (!nama) continue;
      hasil.push(f);
      if (!ketemu.has(nama)) ketemu.set(nama, new Set());
      ketemu.get(nama).add(f.sales);
    }
    return {
      faktur: hasil,
      salesFile: [...new Set(hasil.map((f) => f.sales))],
      ditemukan: kelompok.sales.filter((s) => ketemu.has(s.nama)).map((s) => s.nama),
      tidakAda: kelompok.sales.filter((s) => !ketemu.has(s.nama)).map((s) => s.nama)
    };
  }

  // Teks yang diawali karakter rumus diberi tanda kutip supaya Excel tidak menjalankannya.
  function amanExcel(v) {
    if (typeof v !== 'string') return v;
    return /^[=+\-@\t\r|]/.test(v) ? `'${v}` : v;
  }

  return { bacaBaris, ringkas, status, cekBatas, amanExcel, angka, tanggal, namaSales, saringKelompok, TANPA_SALES };
}));
