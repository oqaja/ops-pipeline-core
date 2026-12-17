// Upload konten affiliate (tab "UPLOAD AFFILIATE NOV" di DASHBOARD KULTURAMA V1) ke channel YouTube SP.
//
// Beda dengan mainUpload.js (KALENDER KONTEN):
// - File diambil langsung pakai DRIVE FILE ID (bukan cari nama di satu folder), support Shared Drive.
// - Mode "jadwalkan sekaligus": tiap run upload sampai MAX_UPLOADS_PER_RUN video untuk baris yang jadwalnya
//   <= AHEAD_DAYS hari ke depan (default 30 hari). Batas harian per akun (MAX_UPLOADS_PER_DAY) default longgar;
//   yang menahan sebenarnya kuota YouTube. Kena limit => berhenti, tunggu kuota reset, run berikutnya lanjut.
// - Kena limit/kuota YouTube => run berhenti, baris TETAP "Belum" (antri), run berikutnya lanjut.
//   Status "Gagal" cuma buat error beneran (file gak ada, file rusak, dll).
// - Kolom status per akun: "STATUS <AKUN>" & "VIDEO ID <AKUN>" (default AKUN = SP).

const { CONFIG } = require("./config");
const { readSheetAsObjects, getHeaderColumnMap, setCellValue } = require("./sheetsHelper");
const { combineDateAndTime, toSheetDateString } = require("./dateUtils");
const { uploadVideo, updateVideoSchedule } = require("./youtubePublisher");
const { findRecentUploadByTitle } = require("./youtubeChannel");

function intEnv(name, fallback) {
  const n = parseInt(process.env[name] || "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const AKUN = String(process.env.AFFILIATE_AKUN || "SP").trim().toUpperCase();

const AFF = {
  SPREADSHEET_ID: process.env.AFFILIATE_SPREADSHEET_ID || CONFIG.KALENDER_SPREADSHEET_ID,
  SHEET_NAME: process.env.AFFILIATE_SHEET_NAME || "UPLOAD AFFILIATE NOV",
  AKUN,

  MAX_UPLOADS_PER_RUN: intEnv("AFFILIATE_MAX_UPLOADS_PER_RUN", 12),
  MAX_UPLOADS_PER_DAY: intEnv("AFFILIATE_MAX_UPLOADS_PER_DAY", 200),
  AHEAD_DAYS: intEnv("AFFILIATE_AHEAD_DAYS", 30), // cuma upload baris yang jadwalnya <= N hari ke depan
  MIN_LEAD_MINUTES: 30, // jadwal tayang minimal 30 menit dari sekarang (biar YouTube sempat proses)
  // Anti dobel: sebelum upload, cek dulu apakah video dgn judul sama sudah masuk channel dalam N jam terakhir.
  DEDUPE_LOOKBACK_HOURS: 6,
  // Baris "Proses" yang lebih tua dari ini & videonya gak ada di YouTube => dianggap run-nya mati, diantrikan lagi.
  // Harus > timeout workflow upload (60 menit).
  STUCK_AFTER_MINUTES: 90,

  COL_TANGGAL: "TANGGAL",
  COL_JAM: "JAM (WIB)",
  COL_JUDUL: "JUDUL",
  COL_BRAND: "BRAND",
  COL_DESKRIPSI: "DESKRIPSI", // opsional: kalau diisi, dipakai sebagai kalimat deskripsi menggantikan judul
  COL_FILE_ID: "DRIVE FILE ID",
  COL_CATATAN: "CATATAN",
  COL_STATUS: `STATUS ${AKUN}`,
  COL_VIDEO_ID: `VIDEO ID ${AKUN}`,

  ST_BELUM: "Belum",
  ST_PROSES: "Proses", // lagi diupload; kalau run mati di tengah jalan, baris ini gak diupload ulang otomatis
  ST_SCHEDULED: "Scheduled",
  ST_TAYANG: "Tayang",
  ST_GAGAL: "Gagal",
  ST_SKIP: "Skip",
};

const LIMIT_REASONS = new Set([
  "quotaExceeded",
  "uploadLimitExceeded",
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "dailyLimitExceeded",
]);

/** True kalau error-nya karena kuota/limit YouTube (=> antri, bukan Gagal). */
function isLimitError(e) {
  const reasons = [];
  const errs = (e && e.errors) || (e && e.response && e.response.data && e.response.data.error && e.response.data.error.errors) || [];
  for (const x of errs) if (x && x.reason) reasons.push(x.reason);
  if (reasons.some((r) => LIMIT_REASONS.has(r))) return true;
  return /quota exceeded|exceeded the number of videos|uploadLimitExceeded|quotaExceeded|rate limit/i.test(String((e && e.message) || e));
}

/** True kalau error-nya soal login/token (refresh token expired dll) => harus berhenti total. */
function isAuthError(e) {
  return /invalid_grant|invalid_client|unauthorized_client|Login Required|invalid credentials/i.test(String((e && e.message) || e));
}

function nowWibString() {
  return toSheetDateString(new Date(), CONFIG.TIMEZONE).slice(0, 16);
}

function todayWibKey() {
  return toSheetDateString(new Date(), CONFIG.TIMEZONE).slice(0, 10);
}

function formatJadwal(date) {
  return toSheetDateString(date, CONFIG.TIMEZONE).slice(0, 16);
}

function buildTitle(judul) {
  // Judul konten affiliate WAJIB huruf kecil semua di YouTube (pembeda dari konten organik).
  const suffix = " #shorts";
  let base = String(judul || "").trim().toLowerCase();
  const max = CONFIG.MAX_TITLE_LENGTH - suffix.length;
  if (base.length > max) base = base.substring(0, max).trim();
  return base + suffix;
}

function buildDescription(judul, brand, deskripsi) {
  // Hashtag channel: SP default #ShoePolice. Akun lain kosong, kecuali diisi lewat env AFFILIATE_EXTRA_TAG
  // (tanpa tanda #), supaya channel DFM/FAP/MT ga ikut bawa hashtag SP.
  const extra = String(process.env.AFFILIATE_EXTRA_TAG || (AKUN === "SP" ? "ShoePolice" : "")).replace(/[^A-Za-z0-9]/g, "");
  const tags = ["#Shorts"];
  if (extra) tags.push(`#${extra}`);
  const brandTag = String(brand || "").replace(/[^A-Za-z0-9]/g, "");
  if (brandTag) tags.unshift(`#${brandTag}`);
  const body = String(deskripsi || "").trim() || String(judul || "").trim();
  const head = `${body}\n\n${tags.join(" ")}`;
  const template = CONFIG.DESCRIPTION_TEMPLATE || "";
  const full = template ? `${head}\n\n${template}` : head;
  return full.substring(0, CONFIG.MAX_DESCRIPTION_LENGTH);
}

/** Download file Drive pakai ID (support Shared Drive). */
async function getDriveFileStream(drive, fileId) {
  const meta = await drive.files.get({
    fileId,
    fields: "id, name, mimeType, size, trashed",
    supportsAllDrives: true,
  });
  if (meta.data.trashed) throw new Error(`File Drive ${fileId} ada di Trash.`);
  if (!String(meta.data.mimeType || "").startsWith("video/")) {
    throw new Error(`File Drive ${fileId} bukan video (${meta.data.mimeType}).`);
  }
  const res = await drive.files.get(
    { fileId, alt: "media", supportsAllDrives: true },
    { responseType: "stream" }
  );
  return { stream: res.data, name: meta.data.name, size: Number(meta.data.size || 0) };
}

async function writeCell(sheets, headerMap, rowNumber, colName, value) {
  const col = headerMap[colName];
  if (!col) throw new Error(`Kolom '${colName}' tidak ada di tab '${AFF.SHEET_NAME}'.`);
  await setCellValue(sheets, AFF.SPREADSHEET_ID, AFF.SHEET_NAME, rowNumber, col, value);
}

// CATATAN dipakai bareng semua akun (SP, DFM, FAP, MT). Tiap akun cuma nulis/baca segmennya sendiri
// ("[SP] ..."), segmen akun lain dibiarin, dipisah " || ". Jadi catatan SP ga ketimpa DFM, dan
// hitungan batas harian per akun tetap benar.
const NOTE_SEP = " || ";

function splitNotes(text) {
  return String(text || "").split(NOTE_SEP).map((x) => x.trim()).filter(Boolean);
}

function getOwnNote(row) {
  return splitNotes(row[AFF.COL_CATATAN]).find((seg) => seg.startsWith(`[${AKUN}] `)) || "";
}

function mergeOwnNote(row, text) {
  const others = splitNotes(row[AFF.COL_CATATAN]).filter((seg) => !seg.startsWith(`[${AKUN}] `));
  return [...others, text].join(NOTE_SEP);
}

async function writeOwnNote(sheets, headerMap, row, text) {
  const merged = mergeOwnNote(row, text);
  await writeCell(sheets, headerMap, row._rowNumber, AFF.COL_CATATAN, merged);
  row[AFF.COL_CATATAN] = merged;
}

// Catatan "[AKUN] Upload sukses <hari ini> ..." dipakai buat ngitung batas harian. Kalau ada catatan lain
// di hari yang sama (mis. Reschedule), bagian "Upload sukses" tetap dipertahankan di depan, dipisah " ; ".
const NOTE_SUB_SEP = " ; ";

function keepUploadHead(row, text) {
  const own = getOwnNote(row);
  const headPrefix = `[${AKUN}] Upload sukses ${todayWibKey()}`;
  if (!own.startsWith(headPrefix) || text.startsWith(`[${AKUN}] Upload sukses`)) return text;
  const head = own.split(NOTE_SUB_SEP)[0];
  return `${head}${NOTE_SUB_SEP}${text.slice(`[${AKUN}] `.length)}`;
}

async function writeNoteIfChanged(sheets, headerMap, row, note) {
  const text = keepUploadHead(row, `[${AKUN}] ${note}`);
  if (getOwnNote(row) === text) return;
  await writeOwnNote(sheets, headerMap, row, text);
}

async function setStatus(sheets, headerMap, row, status) {
  await writeCell(sheets, headerMap, row._rowNumber, AFF.COL_STATUS, status);
  row[AFF.COL_STATUS] = status;
}

/** "2026-12-09 10:20" (WIB) -> epoch ms. */
function parseWib(str) {
  const m = String(str || "").match(/(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/);
  if (!m) return null;
  const ms = Date.parse(`${m[1]}T${m[2]}:00+07:00`);
  return Number.isFinite(ms) ? ms : null;
}

/** Tandai baris sudah punya video di YouTube (hasil upload ATAU ketemu dari pengecekan anti dobel). */
async function markUploaded(sheets, headerMap, row, videoId, jadwal, extra) {
  await writeCell(sheets, headerMap, row._rowNumber, AFF.COL_VIDEO_ID, videoId);
  row[AFF.COL_VIDEO_ID] = videoId;
  await setStatus(sheets, headerMap, row, AFF.ST_SCHEDULED);
  await writeOwnNote(
    sheets,
    headerMap,
    row,
    `[${AKUN}] Upload sukses ${nowWibString()} -> tayang ${formatJadwal(jadwal)} WIB.${extra ? " " + extra : ""}`
  );
}

function jadwalOf(row) {
  return combineDateAndTime(row[AFF.COL_TANGGAL], row[AFF.COL_JAM], CONFIG.TIMEZONE);
}

/** 1) Sinkron status video yang sudah di-upload: Scheduled -> Tayang, + reschedule kalau jam di sheet diubah. */
async function syncScheduledRows(rows, headerMap, { sheets, youtube }) {
  const scheduled = rows.filter(
    (r) => String(r[AFF.COL_STATUS] || "").trim() === AFF.ST_SCHEDULED && String(r[AFF.COL_VIDEO_ID] || "").trim()
  );
  if (scheduled.length === 0) return;

  const byId = new Map(scheduled.map((r) => [String(r[AFF.COL_VIDEO_ID]).trim(), r]));
  const ids = [...byId.keys()];
  const now = Date.now();

  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const res = await youtube.videos.list({ part: ["status"], id: chunk });
    const found = new Map((res.data.items || []).map((v) => [v.id, v.status]));

    for (const id of chunk) {
      const row = byId.get(id);
      const status = found.get(id);
      if (!status) {
        await writeNoteIfChanged(sheets, headerMap, row, `Video ${id} tidak ditemukan di YouTube (dihapus manual?).`);
        continue;
      }
      if (status.privacyStatus === "public") {
        await writeCell(sheets, headerMap, row._rowNumber, AFF.COL_STATUS, AFF.ST_TAYANG);
        continue;
      }

      const expected = jadwalOf(row);
      if (!expected) continue;
      const currentMs = status.publishAt ? new Date(status.publishAt).getTime() : null;
      const diffMs = currentMs === null ? Infinity : Math.abs(currentMs - expected.getTime());
      if (diffMs <= 60 * 1000) continue; // jadwal masih sama

      if (expected.getTime() > now + AFF.MIN_LEAD_MINUTES * 60 * 1000) {
        await updateVideoSchedule(youtube, id, expected);
        await writeNoteIfChanged(sheets, headerMap, row, `Reschedule ${nowWibString()} -> tayang ${formatJadwal(expected)} WIB.`);
        console.log(`  Reschedule baris ${row._rowNumber} (${id}) -> ${expected.toISOString()}`);
      } else {
        await writeNoteIfChanged(sheets, headerMap, row, `Jam di sheet sudah lewat/terlalu mepet, jadwal YouTube gak diubah. Cek manual.`);
      }
    }
  }
}

/**
 * 2) Beresin baris "Proses" sisa run yang mati di tengah upload.
 *    - Videonya ternyata sudah ada di YouTube => tulis VIDEO ID + Scheduled (gak diupload ulang).
 *    - Gak ada & sudah lewat STUCK_AFTER_MINUTES => balikin ke "Belum" biar diupload lagi.
 *    - Gak ada & masih baru => tunggu run berikutnya (YouTube kadang telat nampilin video baru).
 */
async function recoverStuckRows(rows, headerMap, { sheets, youtube }) {
  const stuck = rows.filter((r) => String(r[AFF.COL_STATUS] || "").trim() === AFF.ST_PROSES);
  for (const row of stuck) {
    const judul = String(row[AFF.COL_JUDUL] || "").trim();
    const startedMs = parseWib(getOwnNote(row).match(/Proses upload ([\d-]+ [\d:]+)/)?.[1]);
    const sinceMs = (startedMs || Date.now() - AFF.DEDUPE_LOOKBACK_HOURS * 3600 * 1000) - 10 * 60 * 1000;
    const found = judul ? await findRecentUploadByTitle(youtube, buildTitle(judul), sinceMs) : null;
    const jadwal = jadwalOf(row);

    if (found && jadwal) {
      await markUploaded(sheets, headerMap, row, found.videoId, jadwal, "(Dipulihkan: run sebelumnya terputus, video sudah ada di YouTube.)");
      console.log(`  Pulihkan baris ${row._rowNumber}: video ${found.videoId} sudah ada, gak diupload ulang.`);
      continue;
    }
    const ageMin = startedMs ? (Date.now() - startedMs) / 60000 : Infinity;
    if (ageMin >= AFF.STUCK_AFTER_MINUTES) {
      await setStatus(sheets, headerMap, row, AFF.ST_BELUM);
      await writeNoteIfChanged(sheets, headerMap, row, `Upload sebelumnya terputus & videonya gak ada di YouTube - diantrikan lagi (${nowWibString()}).`);
      console.log(`  Baris ${row._rowNumber} macet di Proses ${Math.round(ageMin)} menit, video gak ada -> balik ke Belum.`);
    } else {
      console.log(`  Baris ${row._rowNumber} masih Proses (${Math.round(ageMin)} menit), cek lagi run berikutnya.`);
    }
  }
}

/** 3) Upload baris "Belum" yang jadwalnya paling dekat. */
async function uploadPendingRows(rows, headerMap, { sheets, drive, youtube }) {
  const now = Date.now();
  const minTime = now + AFF.MIN_LEAD_MINUTES * 60 * 1000;
  const maxTime = now + AFF.AHEAD_DAYS * 24 * 60 * 60 * 1000;
  const todayKey = todayWibKey();

  const uploadedToday = rows.filter((r) =>
    getOwnNote(r).startsWith(`[${AKUN}] Upload sukses ${todayKey}`)
  ).length;
  let quotaLeft = Math.max(0, AFF.MAX_UPLOADS_PER_DAY - uploadedToday);
  console.log(`Upload ${AKUN} hari ini: ${uploadedToday}/${AFF.MAX_UPLOADS_PER_DAY}.`);

  const pending = [];
  for (const row of rows) {
    const status = String(row[AFF.COL_STATUS] || "").trim();
    if (status !== AFF.ST_BELUM && status !== "") continue;
    if (!String(row[AFF.COL_JUDUL] || "").trim()) continue;
    if (String(row[AFF.COL_VIDEO_ID] || "").trim()) continue; // udah punya video, jangan dobel

    const jadwal = jadwalOf(row);
    if (!jadwal) {
      await writeNoteIfChanged(sheets, headerMap, row, `TANGGAL/JAM tidak valid.`);
      continue;
    }
    if (jadwal.getTime() < minTime) {
      // Jadwal lewat: JANGAN langsung publish public (bisa numpuk). Biarin user geser jadwalnya.
      await writeNoteIfChanged(sheets, headerMap, row, `Jadwal ${formatJadwal(jadwal)} WIB sudah lewat - geser TANGGAL/JAM kalau mau tetap diupload.`);
      continue;
    }
    if (jadwal.getTime() > maxTime) continue; // belum waktunya, nanti aja
    pending.push({ row, jadwal });
  }
  pending.sort((a, b) => a.jadwal - b.jadwal);
  console.log(`${pending.length} baris siap upload (window ${AFF.AHEAD_DAYS} hari).`);

  let done = 0;
  for (const { row, jadwal } of pending) {
    if (done >= AFF.MAX_UPLOADS_PER_RUN) break;
    if (quotaLeft <= 0) {
      console.log(`Batas harian ${AFF.MAX_UPLOADS_PER_DAY} upload tercapai, lanjut besok.`);
      break;
    }

    const judul = String(row[AFF.COL_JUDUL]).trim();
    const fileId = String(row[AFF.COL_FILE_ID] || "").trim();
    console.log(`Upload baris ${row._rowNumber}: ${judul} (tayang ${jadwal.toISOString()})`);

    const title = buildTitle(judul);
    let markedProses = false;
    try {
      if (!fileId) throw new Error("DRIVE FILE ID kosong.");

      // Anti dobel: kalau video dgn judul sama baru aja masuk channel, jangan upload lagi.
      const existing = await findRecentUploadByTitle(youtube, title, Date.now() - AFF.DEDUPE_LOOKBACK_HOURS * 3600 * 1000);
      if (existing) {
        await markUploaded(sheets, headerMap, row, existing.videoId, jadwal, "(Video sudah ada di YouTube, gak diupload ulang.)");
        console.log(`  Sudah ada di YouTube (${existing.videoId}), gak diupload ulang.`);
        done++;
        quotaLeft--;
        continue;
      }

      // Tandai "Proses" dulu. Kalau run mati pas upload, baris ini gak dianggap "Belum" lagi.
      await setStatus(sheets, headerMap, row, AFF.ST_PROSES);
      await writeOwnNote(sheets, headerMap, row, `[${AKUN}] Proses upload ${nowWibString()}`);
      markedProses = true;

      const file = await getDriveFileStream(drive, fileId);
      const uploaded = await uploadVideo(youtube, {
        title,
        description: buildDescription(judul, row[AFF.COL_BRAND], row[AFF.COL_DESKRIPSI]),
        fileStream: file.stream,
        privacyStatus: "private",
        publishAt: jadwal.toISOString(),
      });

      await markUploaded(sheets, headerMap, row, uploaded.id, jadwal);
      console.log(`  BERHASIL: ${uploaded.id}`);
      done++;
      quotaLeft--;
    } catch (e) {
      // Upload pasti gagal (error dari API) => "Proses" dibalikin ke "Belum" sebelum lanjut.
      if (markedProses && (isAuthError(e) || isLimitError(e))) await setStatus(sheets, headerMap, row, AFF.ST_BELUM);
      if (isAuthError(e)) throw e; // token bermasalah: stop total biar workflow merah & ketahuan
      if (isLimitError(e)) {
        const jenis = /exceeded the number of videos|uploadLimitExceeded/i.test(String(e.message || e))
          ? "batas upload harian channel"
          : "kuota/limit API YouTube";
        await writeNoteIfChanged(sheets, headerMap, row, `Antri: kena ${jenis} (${nowWibString()}). Otomatis dicoba lagi.`);
        console.log(`  Kena limit YouTube, berhenti dulu: ${e.message}`);
        break;
      }
      await setStatus(sheets, headerMap, row, AFF.ST_GAGAL);
      await writeOwnNote(sheets, headerMap, row, `[${AKUN}] Error upload ${nowWibString()}: ${String(e.message || e).slice(0, 300)}`);
      console.log(`  GAGAL baris ${row._rowNumber}: ${e.message}`);
    }
  }
  console.log(`${done} video di-upload di run ini.`);
}

async function runAffiliateUpload({ sheets, drive, youtube }) {
  console.log(`Tab: ${AFF.SHEET_NAME} | Akun: ${AKUN}`);
  const headerMap = await getHeaderColumnMap(sheets, AFF.SPREADSHEET_ID, AFF.SHEET_NAME);
  for (const col of [AFF.COL_TANGGAL, AFF.COL_JAM, AFF.COL_JUDUL, AFF.COL_FILE_ID, AFF.COL_STATUS, AFF.COL_VIDEO_ID, AFF.COL_CATATAN]) {
    if (!headerMap[col]) throw new Error(`Kolom '${col}' tidak ditemukan di tab '${AFF.SHEET_NAME}'.`);
  }

  const { rows } = await readSheetAsObjects(sheets, AFF.SPREADSHEET_ID, AFF.SHEET_NAME);
  await syncScheduledRows(rows, headerMap, { sheets, youtube });
  await recoverStuckRows(rows, headerMap, { sheets, youtube });
  await uploadPendingRows(rows, headerMap, { sheets, drive, youtube });
  console.log("Selesai proses Affiliate Upload.");
}

module.exports = { runAffiliateUpload, isLimitError, isAuthError, buildTitle, buildDescription };
