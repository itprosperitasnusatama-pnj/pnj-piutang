/*
 * PNJ Piutang - daftar kelompok sales (tampilan khusus).
 *
 * Cara menambah / mengubah:
 *   - "nama"  : nama yang tampil di layar (mis. "Riska").
 *   - "cocok" : ejaan nama sales di laporan 282, TANPA nomor HP. Huruf besar/kecil tidak berpengaruh.
 *               Contoh: laporan menulis "ARISKA - 082268965091", maka cocok: ['RISKA', 'ARISKA'].
 *   - Nama yang belum ada di file tetap boleh ditulis; otomatis ikut tampil begitu muncul di laporan.
 * Setelah file ini diubah, jalankan ulang tugas "Server PNJ Piutang" supaya server memuat versi baru.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PiutangKelompok = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  return [
    {
      id: 'khusus-rizki',
      judul: 'KHUSUS RIZKI',
      sales: [
        { nama: 'Rizki', cocok: ['RIZKI'] },
        { nama: 'Office', cocok: ['OFFICE'] },
        { nama: 'Yani', cocok: ['YANI'] },
        { nama: 'Indri', cocok: ['INDRI'] },
        { nama: 'Bayu', cocok: ['BAYU'] },
        { nama: 'Neni', cocok: ['NENI'] },
        { nama: 'Riska', cocok: ['RISKA', 'ARISKA'] },
        { nama: 'Dian', cocok: ['DIAN'] },
        { nama: 'Aini', cocok: ['AINI'] },
        { nama: 'Lidia', cocok: ['LIDIA'] },
        { nama: 'Zulkifli', cocok: ['ZULKIFLI', 'JULKIFLI'] },
        { nama: 'Wida', cocok: ['WIDA'] },
        { nama: 'Sarah', cocok: ['SARAH'] }
      ]
    }
  ];
}));
