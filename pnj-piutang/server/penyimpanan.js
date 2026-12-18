/*
 * Penyimpanan riwayat import: satu file SQLite (node:sqlite), isi tiap baris
 * dienkripsi AES-256-GCM. Kunci 32 byte disimpan terpisah (file kunci.key).
 * Dipakai bersama oleh server.js dan riwayat.js.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VERSI_FORMAT = 1;

function bacaConfig(configPath) {
  const base = path.dirname(configPath);
  let raw;
  try { raw = JSON.parse(fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { throw new Error(`Config tidak bisa dibaca (${configPath}): ${e.message}`); }
  const c = {
    host: '127.0.0.1',
    port: 8092,
    dataDir: './data',
    fileKunci: '',                 // kosong = <dataDir>\kunci.key
    ipKantor: ['auto'],
    izinkanLanLangsung: true,       // akses langsung (tanpa Cloudflare) dari IP privat LAN
    trustCloudflare: true,
    batasCatatPerJam: 60,
    zonaWaktu: 'Asia/Jakarta',
    ...raw
  };
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) throw new Error('port harus 1-65535');
  if (!Array.isArray(c.ipKantor)) throw new Error('ipKantor harus berupa daftar, contoh ["auto"] atau ["103.10.20.30"]');
  c.dataDir = path.resolve(base, c.dataDir);
  c.fileKunci = c.fileKunci ? path.resolve(base, c.fileKunci) : path.join(c.dataDir, 'kunci.key');
  return c;
}

/** Baca kunci; buat baru bila belum ada (hanya bila buatBila = true). */
function muatKunci(file, buatBila) {
  if (!fs.existsSync(file)) {
    if (!buatBila) throw new Error(`File kunci tidak ada: ${file}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const k = crypto.randomBytes(32);
    fs.writeFileSync(file, k.toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
    return { kunci: k, baru: true };
  }
  const k = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
  if (k.length !== 32) throw new Error(`File kunci rusak (harus 32 byte base64): ${file}`);
  return { kunci: k, baru: false };
}

// id kunci = 8 hex pertama SHA-256 kunci, untuk mendeteksi kunci yang tertukar.
const idKunci = (k) => crypto.createHash('sha256').update(k).digest('hex').slice(0, 8);

function enkripsi(kunci, obj, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', kunci, iv);
  c.setAAD(Buffer.from(aad, 'utf8'));
  const isi = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([Buffer.from([VERSI_FORMAT]), iv, c.getAuthTag(), isi]);
}

function dekripsi(kunci, blob, aad) {
  const b = Buffer.from(blob);
  if (b.length < 30 || b[0] !== VERSI_FORMAT) throw new Error('format data tidak dikenal');
  const d = crypto.createDecipheriv('aes-256-gcm', kunci, b.subarray(1, 13));
  d.setAAD(Buffer.from(aad, 'utf8'));
  d.setAuthTag(b.subarray(13, 29));
  return JSON.parse(Buffer.concat([d.update(b.subarray(29)), d.final()]).toString('utf8'));
}

function bukaDb(cfg, { bacaSaja = false } = {}) {
  let DatabaseSync;
  // sembunyikan peringatan "SQLite is an experimental feature" (modul stabil di Node 22.13+ untuk pemakaian ini)
  const emitAsli = process.emitWarning;
  process.emitWarning = (w, ...a) => (/SQLite/i.test(String(w)) ? undefined : emitAsli.call(process, w, ...a));
  try { ({ DatabaseSync } = require('node:sqlite')); }
  catch { throw new Error(`Modul node:sqlite tidak ada di Node ${process.version}. Pasang Node.js 22.13 LTS atau lebih baru.`); }
  const file = path.join(cfg.dataDir, 'pnj-piutang.db');
  if (bacaSaja && !fs.existsSync(file)) throw new Error(`Database belum ada: ${file}`);
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const db = new DatabaseSync(file, { readOnly: bacaSaja });
  if (!bacaSaja) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS import_log (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        waktu    TEXT NOT NULL,          -- ISO UTC, tidak dienkripsi supaya bisa difilter
        id_kunci TEXT NOT NULL,
        data     BLOB NOT NULL           -- AES-256-GCM: versi(1) | iv(12) | tag(16) | isi
      );
      CREATE INDEX IF NOT EXISTS import_log_waktu ON import_log(waktu);
    `);
  } else {
    db.exec('PRAGMA busy_timeout = 5000;');
  }
  return { db, file };
}

// AAD mengikat isi ke id + waktu, jadi baris tidak bisa ditukar/dipindah tanpa ketahuan.
const aadBaris = (id, waktu) => `pnj-piutang|${id}|${waktu}`;

function simpan(db, kunci, waktu, isi) {
  // id belum diketahui sebelum insert: pakai transaksi, sisipkan dulu, lalu isi data terenkripsi.
  db.exec('BEGIN IMMEDIATE');
  try {
    const { lastInsertRowid } = db.prepare('INSERT INTO import_log (waktu, id_kunci, data) VALUES (?, ?, ?)').run(waktu, idKunci(kunci), Buffer.alloc(0));
    const id = Number(lastInsertRowid);
    db.prepare('UPDATE import_log SET data = ? WHERE id = ?').run(enkripsi(kunci, isi, aadBaris(id, waktu)), id);
    db.exec('COMMIT');
    return id;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function* baca(db, kunci, { dari, sampai } = {}) {
  const syarat = [], arg = [];
  if (dari) { syarat.push('waktu >= ?'); arg.push(dari); }
  if (sampai) { syarat.push('waktu < ?'); arg.push(sampai); }
  const sql = `SELECT id, waktu, id_kunci, data FROM import_log ${syarat.length ? 'WHERE ' + syarat.join(' AND ') : ''} ORDER BY id`;
  for (const r of db.prepare(sql).iterate(...arg)) {
    try {
      yield { id: Number(r.id), waktu: r.waktu, isi: dekripsi(kunci, r.data, aadBaris(Number(r.id), r.waktu)) };
    } catch (e) {
      yield { id: Number(r.id), waktu: r.waktu, rusak: r.id_kunci !== idKunci(kunci) ? 'kunci berbeda' : 'data diubah/rusak' };
    }
  }
}

module.exports = { bacaConfig, muatKunci, idKunci, enkripsi, dekripsi, bukaDb, simpan, baca, aadBaris };
