/* PNJ Piutang — tampilan. Semua data dari file ditulis lewat textContent (tidak pernah innerHTML). */
(function () {
  'use strict';

  const P = window.PiutangParser;
  const MAKS_BYTE = 15 * 1024 * 1024;
  const $ = (id) => document.getElementById(id);
  const rp = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
  const fmtRp = (n) => rp.format(Math.round(n));
  const tglId = new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });

  const keadaan = {
    hasil: null,        // { info, faktur, peringatan }
    ringkasan: null,    // hasil P.ringkas
    file: null,         // { nama, ukuran, sha256 }
    salesDipilih: null,
    hanyaTelat: true,
    detailHanyaTelat: true
  };

  // ---------- util DOM ----------
  function el(tag, opsi, ...anak) {
    const e = document.createElement(tag);
    if (opsi) {
      if (opsi.kelas) e.className = opsi.kelas;
      if (opsi.teks !== undefined) e.textContent = String(opsi.teks);
      if (opsi.attr) for (const [k, v] of Object.entries(opsi.attr)) e.setAttribute(k, v);
    }
    for (const a of anak) if (a) e.appendChild(a);
    return e;
  }
  function pesan(node, teks, jenis) {
    node.textContent = teks || '';
    node.className = 'pesan' + (jenis ? ` pesan-${jenis}` : '');
    node.hidden = !teks;
  }
  function tampilkan(layar) {
    for (const id of ['layar-upload', 'layar-ringkasan', 'layar-detail']) $(id).hidden = id !== layar;
    window.scrollTo(0, 0);
  }
  const tglTampil = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? tglId.format(new Date(iso + 'T00:00:00Z')) : iso);

  // ---------- ambang ----------
  function bacaBatas() {
    const batas = { kuning: Number($('b-kuning').value), merah: Number($('b-merah').value), inklusif: $('b-inklusif').checked };
    try {
      const b = P.cekBatas(batas);
      pesan($('salah-ambang'), '');
      return b;
    } catch (e) {
      pesan($('salah-ambang'), e.message, 'salah');
      return null;
    }
  }
  function labelBatas(b) {
    const op = b.inklusif ? '≥' : '>';
    const awalKuning = b.inklusif ? b.kuning : b.kuning + 1;
    const akhirKuning = b.inklusif ? b.merah - 1 : b.merah;
    return {
      merah: `lewat ${b.inklusif ? '≥ ' : ''}${b.merah} hari`,
      kuning: `lewat ${awalKuning}–${akhirKuning} hari`,
      kolMerah: `Plg ${op} ${b.merah} hari`,
      kolKuning: `Plg ${awalKuning}–${akhirKuning} hari`
    };
  }
  function perbaruiLabel(b) {
    const l = labelBatas(b);
    $('leg-merah').textContent = `Merah: ${l.merah}`;
    $('leg-kuning').textContent = `Kuning: ${l.kuning}`;
    $('k-merah-label').textContent = `Pelanggan ${l.merah}`;
    $('k-kuning-label').textContent = `Pelanggan ${l.kuning}`;
    $('d-merah-label').textContent = `Pelanggan ${l.merah}`;
    $('d-kuning-label').textContent = `Pelanggan ${l.kuning}`;
    $('h-merah').textContent = l.kolMerah;
    $('h-kuning').textContent = l.kolKuning;
    $('k-sisa-label').textContent = `SISA piutang telat (${b.inklusif ? '≥' : '>'} ${b.kuning} hari)`;
  }
  function ubahBatas() {
    const b = bacaBatas();
    if (!b) return;
    perbaruiLabel(b);
    if (keadaan.hasil) {
      keadaan.ringkasan = P.ringkas(keadaan.hasil.faktur, b);
      renderRingkasan();
      if (!$('layar-detail').hidden && keadaan.salesDipilih !== null) renderDetail();
    }
  }
  for (const id of ['b-kuning', 'b-merah', 'b-inklusif']) $(id).addEventListener('change', ubahBatas);

  // ---------- baca file ----------
  async function sha256Hex(buf) {
    if (!(window.crypto && crypto.subtle)) return '';
    const h = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, '0')).join('');
  }
  function jenisFile(buf) {
    const b = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
    const ole = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    if (b.length === 8 && ole.every((x, i) => b[i] === x)) return 'xls';
    if (b[0] === 0x50 && b[1] === 0x4B && b[2] === 0x03 && b[3] === 0x04) return 'xlsx';
    return '';
  }

  async function prosesFile(file) {
    const status = $('status-upload');
    if (!file) return;
    const batas = bacaBatas();
    if (!batas) { pesan(status, 'Perbaiki ambang hari dulu.', 'salah'); return; }
    if (!/\.(xls|xlsx)$/i.test(file.name)) { pesan(status, 'File harus berformat .xls atau .xlsx.', 'salah'); return; }
    if (file.size === 0) { pesan(status, 'File kosong.', 'salah'); return; }
    if (file.size > MAKS_BYTE) { pesan(status, 'File lebih dari 15 MB. Pastikan ini laporan 282 yang benar.', 'salah'); return; }

    pesan(status, 'Membaca file…');
    try {
      const buf = await file.arrayBuffer();
      const jenis = jenisFile(buf);
      if (!jenis) throw new Error('Isi file bukan Excel asli (.xls/.xlsx). File mungkin rusak atau hanya diganti namanya.');
      const wb = XLSX.read(buf, {
        type: 'array', cellFormula: false, cellHTML: false, cellNF: false, cellStyles: false,
        cellDates: false, sheetStubs: false, bookVBA: false, password: ''
      });
      let hasil = null, galat = null;
      for (const nama of wb.SheetNames) {
        const baris = XLSX.utils.sheet_to_json(wb.Sheets[nama], { header: 1, raw: true, defval: null, blankrows: true });
        try { hasil = P.bacaBaris(baris); break; } catch (e) { galat = e; }
      }
      if (!hasil) throw galat || new Error('Sheet laporan tidak ditemukan.');
      keadaan.hasil = hasil;
      keadaan.ringkasan = P.ringkas(hasil.faktur, batas);
      keadaan.file = { nama: file.name.slice(0, 200), ukuran: file.size, sha256: await sha256Hex(buf) };
      keadaan.hanyaTelat = true;
      setPil('f-telat', 'f-semua', true);
      $('cari').value = '';
      pesan(status, '');
      perbaruiLabel(batas);
      renderRingkasan();
      tampilkan('layar-ringkasan');
      catatKeServer();
    } catch (e) {
      const teks = /password|encrypt/i.test(e.message) ? 'File dilindungi password. Export ulang dari sistem tanpa password.' : e.message;
      pesan(status, `Gagal membaca file: ${teks}`, 'salah');
    } finally {
      $('file').value = '';
    }
  }

  $('file').addEventListener('change', (e) => prosesFile(e.target.files && e.target.files[0]));
  const zona = $('zona');
  ['dragenter', 'dragover'].forEach((ev) => zona.addEventListener(ev, (e) => { e.preventDefault(); zona.classList.add('aktif'); }));
  ['dragleave', 'drop'].forEach((ev) => zona.addEventListener(ev, (e) => { e.preventDefault(); zona.classList.remove('aktif'); }));
  zona.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files;
    if (f && f.length > 1) { pesan($('status-upload'), 'Upload satu file saja.', 'salah'); return; }
    prosesFile(f && f[0]);
  });
  // cegah browser membuka file bila dijatuhkan di luar zona
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // ---------- catat ke server (ringkasan saja, tanpa detail faktur) ----------
  async function catatKeServer() {
    const st = $('status-catat');
    if (!/^https?:$/.test(location.protocol)) { pesan(st, ''); return; }
    const r = keadaan.ringkasan;
    const isi = {
      file: keadaan.file,
      laporan: { judul: keadaan.hasil.info.judul.slice(0, 200), periode: keadaan.hasil.info.periode.slice(0, 200) },
      batas: r.batas,
      total: r.total,
      ringkasan: r.baris.slice(0, 2000).map((b) => ({
        sales: b.sales.slice(0, 120), plgMerah: b.plgMerah, plgKuning: b.plgKuning, jumlahPelanggan: b.jumlahPelanggan,
        fakturTelat: b.fakturTelat, jumlahFaktur: b.jumlahFaktur, sisaTelat: b.sisaTelat, sisaTotal: b.sisaTotal
      }))
    };
    try {
      const res = await fetch('api/catat', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isi)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      pesan(st, '');
    } catch (e) {
      pesan(st, 'Ringkasan tetap tampil, tapi log import belum tercatat di server. Laporkan ke Help Desk IT bila berulang.', 'kuning');
    }
  }

  // ---------- ringkasan ----------
  function setPil(idYa, idTidak, ya) {
    $(idYa).setAttribute('aria-pressed', String(ya));
    $(idTidak).setAttribute('aria-pressed', String(!ya));
  }
  function lencana(n, warna) {
    return el('span', { kelas: `lencana ${n > 0 ? 'lencana-' + warna : 'lencana-nol'}`, teks: n });
  }

  function renderRingkasan() {
    const { hasil, ringkasan: r, file } = keadaan;
    $('nama-file').textContent = file.nama;
    const bagian = [];
    if (hasil.info.periode) bagian.push(hasil.info.periode);
    bagian.push(`${hasil.faktur.length.toLocaleString('id-ID')} faktur`);
    if (!hasil.info.perSales) bagian.push('format tanpa grup sales');
    $('info-file').textContent = bagian.join(' · ');
    if (hasil.peringatan.length) {
      pesan($('peringatan'), `${hasil.peringatan.length} baris dilewati karena isinya tidak terbaca. Contoh: ${hasil.peringatan[0]}`, 'kuning');
    } else pesan($('peringatan'), '');

    $('k-sales').textContent = r.total.salesTelat;
    $('k-merah').textContent = r.total.plgMerah;
    $('k-kuning').textContent = r.total.plgKuning;
    $('k-sisa').textContent = `Rp ${fmtRp(r.total.sisaTelat)}`;

    const kata = $('cari').value.trim().toLowerCase();
    const tb = $('isi-ringkasan');
    tb.replaceChildren();
    let tampil = 0;
    for (const b of r.baris) {
      if (keadaan.hanyaTelat && b.plgTelat === 0) continue;
      if (kata && !b.sales.toLowerCase().includes(kata)) continue;
      tampil++;
      const tombol = el('button', { kelas: 'lihat', teks: 'Lihat detail →', attr: { type: 'button', 'aria-label': `Lihat detail ${b.sales}` } });
      tombol.addEventListener('click', () => bukaDetail(b.sales));
      tb.appendChild(el('tr', null,
        el('th', { teks: b.sales, attr: { scope: 'row' } }),
        el('td', { kelas: 'kanan' }, lencana(b.plgMerah, 'merah')),
        el('td', { kelas: 'kanan' }, lencana(b.plgKuning, 'kuning')),
        el('td', { kelas: 'kanan tebal', teks: b.plgTelat }),
        el('td', { kelas: 'kanan', teks: b.fakturTelat }),
        el('td', { kelas: 'kanan', teks: fmtRp(b.sisaTelat) }),
        el('td', null, tombol)
      ));
    }
    $('kosong-ringkasan').hidden = tampil > 0;
    $('t-merah').textContent = r.total.plgMerah;
    $('t-kuning').textContent = r.total.plgKuning;
    $('t-telat').textContent = r.total.plgTelat;
    $('t-faktur').textContent = r.total.fakturTelat;
    $('t-sisa').textContent = fmtRp(r.total.sisaTelat);
  }

  $('cari').addEventListener('input', () => keadaan.ringkasan && renderRingkasan());
  $('f-telat').addEventListener('click', () => { keadaan.hanyaTelat = true; setPil('f-telat', 'f-semua', true); renderRingkasan(); });
  $('f-semua').addEventListener('click', () => { keadaan.hanyaTelat = false; setPil('f-telat', 'f-semua', false); renderRingkasan(); });
  $('ganti-file').addEventListener('click', () => { tampilkan('layar-upload'); $('file').click(); });

  // ---------- detail ----------
  function bukaDetail(sales) {
    keadaan.salesDipilih = sales;
    keadaan.detailHanyaTelat = true;
    setPil('d-telat', 'd-semua', true);
    renderDetail();
    tampilkan('layar-detail');
  }
  const NAMA_STATUS = { merah: 'Lewat batas merah', kuning: 'Lewat batas kuning', aman: 'Aman', belum: 'Belum jatuh tempo' };

  function renderDetail() {
    const b = keadaan.ringkasan.baris.find((x) => x.sales === keadaan.salesDipilih);
    if (!b) { tampilkan('layar-ringkasan'); return; }
    $('remah-sales').textContent = b.sales;
    $('judul-detail').textContent = b.sales;
    $('d-merah').textContent = b.plgMerah;
    $('d-kuning').textContent = b.plgKuning;
    $('d-sisa-telat').textContent = `Rp ${fmtRp(b.sisaTelat)}`;
    $('d-sisa-total').textContent = `Rp ${fmtRp(b.sisaTotal)}`;
    const l = labelBatas(keadaan.ringkasan.batas);
    const tb = $('isi-detail');
    tb.replaceChildren();
    let tampil = 0;
    for (const f of b.faktur) {
      const telat = f.status === 'merah' || f.status === 'kuning';
      if (keadaan.detailHanyaTelat && !telat) continue;
      tampil++;
      const ket = f.status === 'merah' ? `Merah (${l.merah})` : f.status === 'kuning' ? `Kuning (${l.kuning})` : NAMA_STATUS[f.status];
      tb.appendChild(el('tr', { kelas: telat ? `baris-${f.status}` : '' },
        el('th', { teks: f.pelanggan, attr: { scope: 'row' } }),
        el('td', { teks: f.jenis }),
        el('td', { teks: f.nomor }),
        el('td', { teks: tglTampil(f.tanggal) }),
        el('td', { kelas: 'kanan tebal', teks: f.hari }),
        el('td', { kelas: 'kanan', teks: fmtRp(f.sisa) }),
        el('td', null, el('span', { kelas: `status status-${f.status}`, teks: ket }))
      ));
    }
    $('kosong-detail').hidden = tampil > 0;
  }
  $('kembali').addEventListener('click', () => tampilkan('layar-ringkasan'));
  $('d-telat').addEventListener('click', () => { keadaan.detailHanyaTelat = true; setPil('d-telat', 'd-semua', true); renderDetail(); });
  $('d-semua').addEventListener('click', () => { keadaan.detailHanyaTelat = false; setPil('d-telat', 'd-semua', false); renderDetail(); });

  // ---------- export Excel ----------
  const BIRU = 'FF10638F';
  function gayaJudul(row) {
    row.eachCell((c) => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BIRU } };
      c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });
    row.height = 30;
  }
  const isiWarna = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
  const S = (v) => P.amanExcel(v);

  function sheetDetail(wb, daftar, nama) {
    const l = labelBatas(keadaan.ringkasan.batas);
    const ws = wb.addWorksheet(nama, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'Sales', key: 's', width: 26 }, { header: 'Pelanggan', key: 'p', width: 38 },
      { header: 'Jenis', key: 'j', width: 8 }, { header: 'Nomor', key: 'n', width: 12 },
      { header: 'Tanggal', key: 't', width: 12 }, { header: 'Hari', key: 'h', width: 8 },
      { header: 'SISA (Rp)', key: 'x', width: 16 }, { header: 'Status', key: 'st', width: 30 }
    ];
    gayaJudul(ws.getRow(1));
    for (const b of daftar) {
      for (const f of b.faktur) {
        const ket = f.status === 'merah' ? `Merah (${l.merah})` : f.status === 'kuning' ? `Kuning (${l.kuning})` : NAMA_STATUS[f.status];
        const row = ws.addRow({ s: S(b.sales), p: S(f.pelanggan), j: S(f.jenis), n: S(f.nomor), t: S(tglTampil(f.tanggal)), h: f.hari, x: f.sisa, st: ket });
        row.getCell('x').numFmt = '#,##0';
        if (f.status === 'merah') row.eachCell((c) => { c.fill = isiWarna('FFFEE4E2'); });
        else if (f.status === 'kuning') row.eachCell((c) => { c.fill = isiWarna('FFFEF0C7'); });
      }
    }
    ws.autoFilter = { from: 'A1', to: 'H1' };
  }

  async function exportExcel(hanyaSales) {
    const tombol = hanyaSales ? $('export-detail') : $('export');
    tombol.disabled = true;
    try {
      const { ringkasan: r, hasil, file } = keadaan;
      const l = labelBatas(r.batas);
      const wb = new ExcelJS.Workbook();
      wb.creator = 'PNJ Piutang';
      wb.created = new Date();
      const daftar = hanyaSales ? r.baris.filter((b) => b.sales === hanyaSales) : r.baris;

      const ws = wb.addWorksheet('Ringkasan', { views: [{ state: 'frozen', ySplit: 5 }] });
      ws.mergeCells('A1:H1');
      ws.getCell('A1').value = 'Aging Piutang per Sales — PT Prosperitas Nusatama Jaya';
      ws.getCell('A1').font = { bold: true, size: 14, color: { argb: BIRU } };
      ws.mergeCells('A2:H2');
      ws.getCell('A2').value = S(`${hasil.info.periode || ''}  ·  File: ${file.nama}`);
      ws.mergeCells('A3:H3');
      ws.getCell('A3').value = `Merah = ${l.merah}, Kuning = ${l.kuning}. Satu pelanggan dihitung sekali per sales, di kategori faktur paling lamanya.`;
      ws.getCell('A3').font = { italic: true, color: { argb: 'FF475467' } };
      const judul = ws.getRow(5);
      judul.values = ['Sales', l.kolMerah, l.kolKuning, 'Total plg telat', 'Jumlah pelanggan', 'Faktur telat', 'SISA telat (Rp)', 'SISA total (Rp)'];
      gayaJudul(judul);
      ws.columns = [{ width: 30 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 12 }, { width: 18 }, { width: 18 }];
      for (const b of daftar) {
        const row = ws.addRow([S(b.sales), b.plgMerah, b.plgKuning, b.plgTelat, b.jumlahPelanggan, b.fakturTelat, b.sisaTelat, b.sisaTotal]);
        row.getCell(7).numFmt = '#,##0';
        row.getCell(8).numFmt = '#,##0';
        if (b.plgMerah > 0) row.getCell(2).fill = isiWarna('FFFEE4E2');
        if (b.plgKuning > 0) row.getCell(3).fill = isiWarna('FFFEF0C7');
      }
      if (!hanyaSales) {
        const t = r.total;
        const row = ws.addRow(['Total semua sales', t.plgMerah, t.plgKuning, t.plgTelat, '', t.fakturTelat, t.sisaTelat, t.sisaTotal]);
        row.font = { bold: true };
        row.getCell(7).numFmt = '#,##0';
        row.getCell(8).numFmt = '#,##0';
      }
      sheetDetail(wb, daftar, 'Detail faktur');

      const data = await wb.xlsx.writeBuffer();
      const blob = new Blob([data], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const aman = (s) => s.replace(/[^\w\- ]+/g, '').trim().slice(0, 40) || 'sales';
      const tgl = new Date().toISOString().slice(0, 10);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = hanyaSales ? `Aging-Piutang-${aman(hanyaSales)}-${tgl}.xlsx` : `Aging-Piutang-per-Sales-${tgl}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) {
      pesan($('status-catat'), `Export gagal: ${e.message}`, 'salah');
    } finally {
      tombol.disabled = false;
    }
  }
  $('export').addEventListener('click', () => exportExcel(null));
  $('export-detail').addEventListener('click', () => exportExcel(keadaan.salesDipilih));

  // batas awal
  const awal = bacaBatas();
  if (awal) perbaruiLabel(awal);
}());
