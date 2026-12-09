const { getGoogleAuthClients } = require("../src/lib/googleAuth");
const { getYoutubeClient } = require("../src/lib/youtubeAuth");
const { sendQueuedReplies } = require("../src/lib/replySender");

(async () => {
  console.log("SP YouTube - Kirim Balasan Komentar - mulai jalan");
  const { sheets } = await getGoogleAuthClients();
  const { youtube } = await getYoutubeClient();
  await sendQueuedReplies({ sheets, youtube });
})().catch((e) => {
  console.error("FATAL ERROR:", e);
  process.exit(1);
});
