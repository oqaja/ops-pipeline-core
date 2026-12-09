/**
 * Insight_Trigger.gs
 * =====================================================
 * Taruh file ini di project Apps Script yang SAMA dengan SP_Trigger.gs
 * ("Instagram sp Automation"). Pakai GITHUB_TOKEN & GITHUB_REPO yang sudah
 * ada di Script Properties - nggak perlu setup token baru.
 *
 * Fungsinya: mengirim sinyal ke GitHub Actions di jam yang presisi buat
 * workflow insight, karena cron GitHub sering telat berjam-jam / kelewat.
 * Cron GitHub tetap ada sebagai cadangan.
 *
 * SETUP (sekali saja):
 * 1. Pastikan zona waktu project = (GMT+07:00) Jakarta:
 *    Project Settings > Time zone.
 * 2. Jalankan fungsi insightSetupTriggers() SEKALI dari editor.
 * 3. Cek: menu Triggers (ikon jam) harus berisi 10 trigger insight (plus 1 trigger lama SP_Trigger).
 * =====================================================
 */

// Jadwal (jam WIB). Ubah di sini kalau mau, lalu jalankan insightSetupTriggers() lagi.
var INSIGHT_JADWAL = [
  // fungsi pemicu,              tiap 30 menit / jam-jam harian
  { fn: "insightTiap30Menit",  tiapMenit: 30 },          // SP YT Post Insights + Comments Tracker
  { fn: "insightPostIG",       jam: [6] },               // Post Insights IG SP, NSP, FP
  { fn: "insightAkunIG",       jam: [11, 16] },          // Account Insights IG SP, NSP, FP
  { fn: "arsipKomentarIG",     jam: [21] },              // Archive Comments IG SP, NSP, FP
  { fn: "insightPostTiktok",   jam: [20] },              // SP TikTok Post Insights
  { fn: "snapshotAkun",        jam: [1, 13] },           // Account Snapshot SP YT & TikTok
  { fn: "insightAffiliate",    jam: [6, 18] },           // Affiliate Insight SP, DFM, FAP, MT
];

function insightTiap30Menit() { kirimSinyalInsight_("insight-tiap-30-menit"); }
function insightPostIG()      { kirimSinyalInsight_("insight-post-ig"); }
function insightAkunIG()      { kirimSinyalInsight_("insight-akun-ig"); }
function arsipKomentarIG()    { kirimSinyalInsight_("arsip-komentar-ig"); }
function insightPostTiktok()  { kirimSinyalInsight_("insight-post-tiktok"); }
function snapshotAkun()       { kirimSinyalInsight_("snapshot-akun"); }
function insightAffiliate()   { kirimSinyalInsight_("insight-affiliate"); }

function kirimSinyalInsight_(eventType) {
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty("GITHUB_TOKEN");
  var repo = props.getProperty("GITHUB_REPO");
  if (!token || !repo) {
    Logger.log("GAGAL: GITHUB_TOKEN dan/atau GITHUB_REPO belum di-set di Script Properties.");
    return;
  }
  var response = UrlFetchApp.fetch("https://api.github.com/repos/" + repo + "/dispatches", {
    method: "post",
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" },
    contentType: "application/json",
    payload: JSON.stringify({ event_type: eventType }),
    muteHttpExceptions: true,
  });
  var code = response.getResponseCode();
  if (code === 204) {
    Logger.log("OK - sinyal " + eventType + " terkirim.");
  } else {
    Logger.log("GAGAL kirim " + eventType + " (HTTP " + code + "): " + response.getContentText());
  }
}

/** Jalankan SEKALI untuk memasang semua trigger insight (aman dijalankan ulang). */
function insightSetupTriggers() {
  insightRemoveTriggers();
  var total = 0;
  INSIGHT_JADWAL.forEach(function (j) {
    if (j.tiapMenit) {
      ScriptApp.newTrigger(j.fn).timeBased().everyMinutes(j.tiapMenit).create();
      total++;
    } else {
      j.jam.forEach(function (h) {
        ScriptApp.newTrigger(j.fn).timeBased().atHour(h).everyDays(1).inTimezone("Asia/Jakarta").create();
        total++;
      });
    }
  });
  Logger.log("Trigger insight dipasang: " + total + " trigger.");
}

/** Hapus semua trigger insight (trigger SP_Trigger.gs nggak ikut kehapus). */
function insightRemoveTriggers() {
  var nama = INSIGHT_JADWAL.map(function (j) { return j.fn; });
  var removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (nama.indexOf(t.getHandlerFunction()) !== -1) {
      ScriptApp.deleteTrigger(t);
      removed++;
    }
  });
  Logger.log("Trigger insight dihapus: " + removed + ".");
}

/** Tes manual: kirim satu sinyal ringan (Account Snapshot SP YT & TikTok). */
function insightTesKoneksi() { snapshotAkun(); }
