(async () => {
  const akun = String(process.env.AFFILIATE_AKUN || "SP").toUpperCase();
  console.log("========================================");
  console.log(`Affiliate Upload - akun ${akun} - mulai jalan`);
  console.log("========================================");
  // Cek token DULU sebelum load modul lain (config.js langsung error kalau env akun ini belum lengkap).
  if (!process.env.YT_REFRESH_TOKEN) {
    console.log(`Secret ${akun}_YT_REFRESH_TOKEN belum di-set di repo ini - akun ${akun} di-skip.`);
    return;
  }
  const { getGoogleAuthClients } = require("../src/lib/googleAuth");
  const { getYoutubeClient } = require("../src/lib/youtubeAuth");
  const { assertExpectedChannel } = require("../src/lib/youtubeChannel");
  const { CONFIG } = require("../src/lib/config");
  const { runAffiliateUpload } = require("../src/lib/affiliateUpload");
  const { sheets, drive } = await getGoogleAuthClients();
  const { youtube } = await getYoutubeClient();
  // Script ini juga dipakai akun lain (DFM dst) - pengecekan nama channel cuma buat SP.
  if (akun === "SP") await assertExpectedChannel(youtube, CONFIG.EXPECTED_CHANNEL_TITLE);
  await runAffiliateUpload({ sheets, drive, youtube });
})().catch((e) => {
  console.error("FATAL ERROR:", e);
  process.exit(1);
});
