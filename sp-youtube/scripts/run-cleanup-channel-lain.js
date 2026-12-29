const { getGoogleAuthClients } = require("../src/lib/googleAuth");
const { getYoutubeClient } = require("../src/lib/youtubeAuth");
const { cleanupForeignVideos } = require("../src/lib/insightsTracker");

(async () => {
  const hapus = process.env.HAPUS === "true";
  console.log(`SP YouTube - Bersihkan video channel lain - mode: ${hapus ? "HAPUS" : "cek saja"}`);
  const { sheets } = await getGoogleAuthClients();
  const { youtube } = await getYoutubeClient();
  await cleanupForeignVideos({ sheets, youtube }, { hapus });
})().catch((e) => {
  console.error("FATAL ERROR:", e);
  process.exit(1);
});
