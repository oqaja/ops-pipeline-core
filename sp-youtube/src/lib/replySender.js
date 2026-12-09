// Kirim balasan komentar YouTube SP yang diantriin dari TIMELINE KALENDER (tab "Youtube Sp Balasan"
// di spreadsheet insight). Jalan per batch: semua baris STATUS = "Antri" dikirim sekaligus.
//
// Status: Antri -> Terkirim (sukses) / Gagal (error beneran, alasan di CATATAN) / tetap Antri (kena kuota).
// "Batal" diisi dari TIMELINE KALENDER kalau balasan nggak jadi dikirim.

const { CONFIG } = require("./config");
const { ensureSheetWithHeaders, readSheetAsObjects, getHeaderColumnMap, setCellValue } = require("./sheetsHelper");
const { toSheetDateString } = require("./dateUtils");

const REPLY_SHEET_NAME = "Youtube Sp Balasan";
const REPLY_HEADERS = ["ID", "COMMENT ID", "VIDEO ID", "KOMENTAR", "BALASAN", "STATUS", "DIBUAT", "DIKIRIM", "REPLY ID", "CATATAN"];
const MAX_PER_RUN = 50; // 50 unit kuota per balasan -> 50 balasan = 2.500 unit

const LIMIT_REASONS = new Set(["quotaExceeded", "rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"]);

function errReasons(e) {
  const errs = (e && e.errors) || (e && e.response && e.response.data && e.response.data.error && e.response.data.error.errors) || [];
  return errs.map((x) => x && x.reason).filter(Boolean);
}
function isLimitError(e) {
  return errReasons(e).some((r) => LIMIT_REASONS.has(r)) || /quota|rate limit/i.test(String((e && e.message) || e));
}
function isAuthError(e) {
  return /invalid_grant|invalid_client|unauthorized_client|Login Required|invalid credentials|insufficient.*(scope|permission)/i.test(
    String((e && e.message) || e)
  );
}
function nowWib() {
  return toSheetDateString(new Date(), CONFIG.TIMEZONE).slice(0, 16);
}

async function sendQueuedReplies({ sheets, youtube }) {
  const ssId = CONFIG.INSIGHTS_SPREADSHEET_ID;
  await ensureSheetWithHeaders(sheets, ssId, REPLY_SHEET_NAME, REPLY_HEADERS);
  const headerMap = await getHeaderColumnMap(sheets, ssId, REPLY_SHEET_NAME);
  for (const h of REPLY_HEADERS) if (!headerMap[h]) throw new Error(`Kolom '${h}' nggak ada di tab '${REPLY_SHEET_NAME}'.`);
  const write = (row, col, val) => setCellValue(sheets, ssId, REPLY_SHEET_NAME, row, headerMap[col], val);

  const { rows } = await readSheetAsObjects(sheets, ssId, REPLY_SHEET_NAME);
  const antri = rows.filter((r) => String(r.STATUS || "").trim() === "Antri");
  console.log(`${antri.length} balasan antri.`);

  let sent = 0;
  for (const row of antri.slice(0, MAX_PER_RUN)) {
    const parentId = String(row["COMMENT ID"] || "").trim().split(".")[0]; // balasan selalu ke komentar utama
    const text = String(row.BALASAN || "").trim();
    if (!parentId || !text) {
      await write(row._rowNumber, "STATUS", "Gagal");
      await write(row._rowNumber, "CATATAN", `${nowWib()}: COMMENT ID atau BALASAN kosong.`);
      continue;
    }
    try {
      const res = await youtube.comments.insert({
        part: ["snippet"],
        requestBody: { snippet: { parentId, textOriginal: text } },
      });
      await write(row._rowNumber, "REPLY ID", res.data.id);
      await write(row._rowNumber, "DIKIRIM", nowWib());
      await write(row._rowNumber, "STATUS", "Terkirim");
      await write(row._rowNumber, "CATATAN", "");
      sent++;
      console.log(`  Terkirim ke ${parentId}: ${res.data.id}`);
    } catch (e) {
      const msg = String((e && e.message) || e).slice(0, 250);
      if (isAuthError(e)) throw e; // token bermasalah: workflow merah biar ketahuan
      if (isLimitError(e)) {
        await write(row._rowNumber, "CATATAN", `${nowWib()}: kena kuota/limit YouTube, tetap antri. Klik kirim lagi nanti.`);
        console.log(`  Kena limit YouTube, berhenti dulu: ${msg}`);
        break;
      }
      await write(row._rowNumber, "STATUS", "Gagal");
      await write(row._rowNumber, "CATATAN", `${nowWib()}: ${msg}`);
      console.log(`  GAGAL ke ${parentId}: ${msg}`);
    }
  }
  if (antri.length > MAX_PER_RUN) console.log(`Sisa ${antri.length - MAX_PER_RUN} balasan nunggu batch berikutnya.`);
  console.log(`${sent} balasan terkirim.`);
  return { sent, queued: antri.length };
}

module.exports = { sendQueuedReplies, REPLY_SHEET_NAME, REPLY_HEADERS };
