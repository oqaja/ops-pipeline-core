// Seragamkan judul video affiliate di YouTube: huruf kecil semua + akhiran " #shorts".
// Baca VIDEO ID dari tab affiliate, ambil judul sekarang dari YouTube, update HANYA kalau beda.
// Env: FROM_NO / TO_NO (rentang kolom NO), DRY_RUN=true (default: false), AFFILIATE_AKUN (default SP).
(async () => {
  const akun = String(process.env.AFFILIATE_AKUN || "SP").toUpperCase();
  const fromNo = parseInt(process.env.FROM_NO || "1", 10);
  const toNo = parseInt(process.env.TO_NO || "100000", 10);
  const dryRun = String(process.env.DRY_RUN || "false").toLowerCase() === "true";
  console.log(`Lowercase judul affiliate - akun ${akun} - NO ${fromNo}..${toNo} - dryRun=${dryRun}`);

  const { CONFIG } = require("../src/lib/config");
  const { getGoogleAuthClients } = require("../src/lib/googleAuth");
  const { getYoutubeClient } = require("../src/lib/youtubeAuth");
  const { readSheetAsObjects } = require("../src/lib/sheetsHelper");
  const { getVideoStatus, updateVideoDetails } = require("../src/lib/youtubePublisher");

  const spreadsheetId = process.env.AFFILIATE_SPREADSHEET_ID || CONFIG.KALENDER_SPREADSHEET_ID;
  const sheetName = process.env.AFFILIATE_SHEET_NAME || "UPLOAD AFFILIATE NOV";
  const { sheets } = await getGoogleAuthClients();
  const { youtube } = await getYoutubeClient();
  const { rows } = await readSheetAsObjects(sheets, spreadsheetId, sheetName);

  const suffix = " #shorts";
  const max = CONFIG.MAX_TITLE_LENGTH - suffix.length;
  let changed = 0, same = 0, missing = 0, failed = 0;

  if (dryRun) {
    try {
      const me = await youtube.channels.list({ part: ["snippet"], mine: true });
      for (const c of (me.data.items || [])) console.log(`TOKEN CHANNEL: ${c.id} "${c.snippet.title}"`);
    } catch (e) { console.log("channels.list gagal:", String((e && e.message) || e).slice(0, 120)); }
  }
  for (const row of rows) {
    const no = parseInt(String(row["NO"] || "").trim(), 10);
    const videoId = String(row[`VIDEO ID ${akun}`] || "").trim();
    if (!videoId || !(no >= fromNo && no <= toNo)) continue;
    try {
      const v = await getVideoStatus(youtube, videoId);
      if (!v) { missing++; console.log(`NO ${no} ${videoId}: video tidak ditemukan`); continue; }
      if (dryRun) console.log(`INFO NO ${no} ${videoId}: channel=${v.snippet.channelId} "${v.snippet.channelTitle}" privacy=${v.status && v.status.privacyStatus} publishAt=${v.status && v.status.publishAt || "-"}`);
      let base = String(v.snippet.title || "").replace(/\s*#shorts\s*$/i, "").trim().toLowerCase();
      if (base.length > max) base = base.substring(0, max).trim();
      const next = base + suffix;
      if (next === v.snippet.title) { same++; continue; }
      console.log(`NO ${no} ${videoId}: "${v.snippet.title}" -> "${next}"`);
      if (!dryRun) await updateVideoDetails(youtube, videoId, v.snippet, { title: next, description: v.snippet.description });
      changed++;
    } catch (e) {
      failed++;
      const msg = String((e && e.message) || e).slice(0, 200);
      console.log(`NO ${no} ${videoId}: GAGAL - ${msg}`);
      if (/quota/i.test(msg)) { console.log("Kuota habis - berhenti."); break; }
    }
  }
  console.log(`Selesai. diubah=${changed} sudah-sesuai=${same} tidak-ada=${missing} gagal=${failed}${dryRun ? " (DRY RUN)" : ""}`);
})().catch((e) => { console.error("FATAL ERROR:", e); process.exit(1); });
