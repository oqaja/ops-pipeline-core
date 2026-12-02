/**
 * sheetReader.js
 * Port dari SP_SheetReader.gs (Modul 1) - baca sheet "KALENDER KONTEN",
 * balikin row-row yang siap diproses SEKARANG.
 */

const { CONFIG } = require("./config");
const { readSheetAsObjects } = require("./sheetsHelper");
const { isSameDateInTimezone, toMinutesOfDay, nowMinutesInTimezone, compareDateToToday, parseMonthToken, serialToDate } = require("./dateUtils");

/**
 * "Upload sekarang" dari TIMELINE KALENDER ngirim nomor baris + judul lewat client_payload
 * (workflow nerusin jadi env FORCE_ROW / FORCE_TITLE). Baris itu boleh lewat cek "tanggal = hari ini"
 * selama jadwalnya udah lewat (hari sebelumnya, atau hari ini & jam up udah lewat). Judul dicek juga
 * biar nggak salah baris kalau sheet bergeser.
 */
function isForcedRow(row) {
  const r = parseInt(String(process.env.FORCE_ROW || "").trim(), 10);
  if (!(r >= 2) || row._rowNumber !== r) return false;
  return String(row["JUDUL KONTEN"] || "").trim() === String(process.env.FORCE_TITLE || "").trim();
}

// Batas telat buat jaring pengaman (samain sama preflight: env PREFLIGHT_MAKS_TELAT_JAM, default 24 jam).
const MAKS_TELAT_JAM = (() => {
  const n = parseFloat(String(process.env.PREFLIGHT_MAKS_TELAT_JAM ?? "").trim());
  return Number.isFinite(n) && n >= 0 ? n : 24;
})();

/** TANGGAL (serial Sheets / "dd-Agu-yyyy" / "dd/mm/yyyy" / "yyyy-mm-dd") + JAM UP -> Date (WIB = UTC+7). */
function jadwalWib(tanggal, jam) {
  const menit = toMinutesOfDay(jam);
  if (menit === null) return null;
  let y, m, d;
  if (typeof tanggal === "number") {
    const t = serialToDate(Math.floor(tanggal));
    y = t.getUTCFullYear(); m = t.getUTCMonth(); d = t.getUTCDate();
  } else {
    const parts = String(tanggal || "").trim().split(/[\/\-\s]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const yearFirst = /^\d{4}$/.test(parts[0]);
    d = parseInt(yearFirst ? parts[2] : parts[0], 10);
    m = parseMonthToken(parts[1]);
    y = parseInt(yearFirst ? parts[0] : parts[2], 10);
    if (isNaN(d) || isNaN(m) || isNaN(y)) return null;
  }
  return new Date(Date.UTC(y, m, d, 0, menit) - 7 * 3600000);
}

/** Setara spGetReadyRows(). */
async function getReadyRows(sheets) {
  const { rows } = await readSheetAsObjects(sheets, CONFIG.KALENDER_SPREADSHEET_ID, CONFIG.SHEET_NAME);
  const now = new Date();
  return rows.filter((row) => isReadyToPost(row, now));
}

/** Setara spIsReadyToPost_. Debug log hanya untuk row akun ini biar tidak berisik. */
function isReadyToPost(row, now) {
  const akun = String(row["AKUN"] || "").trim().toUpperCase();
  if (akun !== CONFIG.AKUN) return false;

  const reject = (alasan) => {
    console.log(`  [skip ${CONFIG.AKUN}] '${row["JUDUL KONTEN"]}' - ${alasan} (TANGGAL=${JSON.stringify(row["TANGGAL"])}, JAM=${JSON.stringify(row[CONFIG.JAM_COLUMN])}, STATUS=${JSON.stringify(row[CONFIG.STATUS_COLUMN])})`);
    return false;
  };

  // Status & jenis konten yang tidak cocok = row lama / bukan giliran -> skip diam-diam (biar log tidak penuh).
  const statusIg = String(row[CONFIG.STATUS_COLUMN] || "").trim().toUpperCase();
  const isApprovedStatus =
    statusIg === CONFIG.READY_STATUS_VALUE.toUpperCase() || statusIg === CONFIG.SCHEDULED_STATUS_VALUE.toUpperCase();
  if (!isApprovedStatus) return false;

  const jenisKonten = String(row["JENIS KONTEN"] || "").trim();
  const isSupported = CONFIG.SUPPORTED_JENIS_KONTEN.some((allowed) => allowed.toLowerCase() === jenisKonten.toLowerCase());
  if (!isSupported) return false;

  if (isForcedRow(row)) {
    const cmp = compareDateToToday(row["TANGGAL"], now, CONFIG.TIMEZONE);
    const jam = toMinutesOfDay(row[CONFIG.JAM_COLUMN]);
    if (cmp === null) return reject("paksa upload: tanggal gagal di-parse");
    if (cmp > 0 || (cmp === 0 && jam !== null && jam > nowMinutesInTimezone(CONFIG.TIMEZONE))) return reject("paksa upload: jadwalnya masih nanti, ikut jadwal biasa");
    console.log(`  [paksa ${CONFIG.AKUN}] '${row["JUDUL KONTEN"]}' - upload sekarang dari TIMELINE KALENDER.`);
    return true;
  }

  // Jaring pengaman: jadwal hari sebelumnya yang belum lewat MAKS_TELAT_JAM (status Ready = udah lolos preflight)
  // langsung diupload sekarang, nggak nunggu ganti tanggal.
  const cmpHari = compareDateToToday(row["TANGGAL"], now, CONFIG.TIMEZONE);
  if (cmpHari === -1) {
    const jadwal = jadwalWib(row["TANGGAL"], row[CONFIG.JAM_COLUMN]);
    if (!jadwal) return reject("tanggal kemarin tapi jam up kosong / gagal di-parse");
    const telatJam = (now.getTime() - jadwal.getTime()) / 3600000;
    if (telatJam > MAKS_TELAT_JAM) return reject(`jadwal udah lewat ${Math.round(telatJam)} jam (batas ${MAKS_TELAT_JAM} jam)`);
    console.log(`  [telat ${CONFIG.AKUN}] '${row["JUDUL KONTEN"]}' - jadwalnya lewat ${Math.round(telatJam)} jam, upload sekarang.`);
    return true;
  }

  if (!isSameDateInTimezone(row["TANGGAL"], now, CONFIG.TIMEZONE)) return reject("tanggal bukan hari ini / gagal di-parse");

  const jamUpMinutes = toMinutesOfDay(row[CONFIG.JAM_COLUMN]);
  if (jamUpMinutes === null) return reject("jam up kosong / gagal di-parse");

  const nowMinutes = nowMinutesInTimezone(CONFIG.TIMEZONE);
  if (jamUpMinutes > nowMinutes) return reject(`belum waktunya (jam up ${jamUpMinutes}m > sekarang ${nowMinutes}m)`);

  console.log(`  [siap ${CONFIG.AKUN}] '${row["JUDUL KONTEN"]}' - lolos semua cek.`);
  return true;
}

/** Setara spGetReadyRows tapi tanpa filter tanggal/jam - dipakai pre-check validasi. */
async function getAllRawRows(sheets) {
  const { rows } = await readSheetAsObjects(sheets, CONFIG.KALENDER_SPREADSHEET_ID, CONFIG.SHEET_NAME);
  return rows;
}

module.exports = { getReadyRows, getAllRawRows, isReadyToPost, jadwalWib };
