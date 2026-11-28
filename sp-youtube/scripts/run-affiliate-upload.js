const { getGoogleAuthClients } = require("../src/lib/googleAuth");
const { getYoutubeClient } = require("../src/lib/youtubeAuth");
const { runAffiliateUpload } = require("../src/lib/affiliateUpload");

(async () => {
  console.log("========================================");
  const akun = String(process.env.AFFILIATE_AKUN || "SP").toUpperCase();
  console.log(`Affiliate Upload - akun ${akun} - mulai jalan`);
  console.log("========================================");
  if (!process.env.YT_REFRESH_TOKEN) {
    console.log(`Secret ${akun}_YT_REFRESH_TOKEN belum di-set di repo ini - akun ${akun} di-skip.`);
    return;
  }
  const { sheets, drive } = await getGoogleAuthClients();
  const { youtube } = await getYoutubeClient();
  await runAffiliateUpload({ sheets, drive, youtube });
})().catch((e) => {
  console.error("FATAL ERROR:", e);
  process.exit(1);
});
