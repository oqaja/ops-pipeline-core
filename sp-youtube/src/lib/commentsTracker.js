const { CONFIG } = require("./config");
const { ensureSheetWithHeaders, upsertRowByKey, readSheetAsObjects, setRowValues } = require("./sheetsHelper");
const { getState, setState } = require("./stateStore");
const { getChannelInfo, listUploadsPage } = require("./youtubeChannel");

const COMMENT_HEADERS = ["Video ID", "Judul Video", "Comment ID", "Nama", "Komentar", "Likes", "Tanggal Komentar", "Balasan?", "Parent Comment ID", "Terakhir Ditarik", "Dari Channel?"];

// Tiap run: SELALU cek video terbaru yang sudah tayang dulu (biar komentar baru cepat masuk & bisa dibalas
// dari TIMELINE KALENDER), baru lanjut sisa jatah buat video lama lewat cursor yang muter.
const RECENT_VIDEOS = 20;
const CURSOR_VIDEOS = 30;

const VIDEO_CURSOR_KEY = "SP_YT_COMMENTS_VIDEO_CURSOR";

const fromChannel = (snippet, channelId) =>
  !!(channelId && snippet && snippet.authorChannelId && snippet.authorChannelId.value === channelId);

async function fetchCommentsForVideo(youtube, videoId, channelId) {
  const results = [];
  let pageToken = null;

  do {
    let res;
    try {
      res = await youtube.commentThreads.list({
        part: ["snippet", "replies"],
        videoId,
        maxResults: 100,
        pageToken: pageToken || undefined,
        textFormat: "plainText",
      });
    } catch (e) {
      // Video dengan komentar dimatikan/dibatasi akan error di sini - lewati saja, bukan fatal.
      console.log(`  (info) Gagal ambil komentar video ${videoId}: ${e.message}`);
      return results;
    }

    for (const thread of res.data.items || []) {
      const top = thread.snippet.topLevelComment.snippet;
      results.push({
        commentId: thread.snippet.topLevelComment.id,
        nama: top.authorDisplayName,
        komentar: top.textDisplay,
        likes: top.likeCount,
        tanggal: top.publishedAt,
        balasan: false,
        parentId: "",
        dariChannel: fromChannel(top, channelId),
      });

      if (thread.replies) {
        for (const reply of thread.replies.comments) {
          results.push({
            commentId: reply.id,
            nama: reply.snippet.authorDisplayName,
            komentar: reply.snippet.textDisplay,
            likes: reply.snippet.likeCount,
            tanggal: reply.snippet.publishedAt,
            balasan: true,
            parentId: thread.snippet.topLevelComment.id,
            dariChannel: fromChannel(reply.snippet, channelId),
          });
        }
      }
    }

    pageToken = res.data.nextPageToken || null;
  } while (pageToken);

  return results;
}

async function runCommentsTracker({ sheets, youtube }) {
  const { uploadsPlaylistId, channelId } = await getChannelInfo(youtube);
  await ensureSheetWithHeaders(sheets, CONFIG.INSIGHTS_SPREADSHEET_ID, CONFIG.COMMENTS_SHEET_NAME, COMMENT_HEADERS);

  const { headers, rows: existingRows } = await readSheetAsObjects(sheets, CONFIG.INSIGHTS_SPREADSHEET_ID, CONFIG.COMMENTS_SHEET_NAME);
  if (headers && !headers.includes("Dari Channel?")) {
    // Sheet lama belum punya kolom ini: tulis ulang baris judul kolom (kolom lama nggak berubah urutannya).
    await setRowValues(sheets, CONFIG.INSIGHTS_SPREADSHEET_ID, CONFIG.COMMENTS_SHEET_NAME, 1, COMMENT_HEADERS);
  }
  const existingCommentIds = new Set(existingRows.map((r) => String(r["Comment ID"] || "").trim()));

  // 1) Video terbaru yang sudah tayang (selalu)
  const nowMs = Date.now();
  const recent = [];
  {
    let tok = null;
    for (let p = 0; p < 3 && recent.length < RECENT_VIDEOS; p++) {
      const page = await listUploadsPage(youtube, uploadsPlaylistId, tok, 50);
      for (const v of page.items) {
        const t = Date.parse(v.publishedAt || "");
        if (Number.isFinite(t) && t <= nowMs && recent.length < RECENT_VIDEOS) recent.push(v);
      }
      tok = page.nextPageToken;
      if (!tok) break;
    }
  }
  const recentIds = new Set(recent.map((v) => v.videoId));

  // 2) Video lama lewat cursor yang muter
  const pageToken = await getState(sheets, VIDEO_CURSOR_KEY);
  console.log(pageToken ? "Melanjutkan cursor video lama..." : "Cursor video lama mulai dari awal.");
  // Satu halaman per run, biar cursor nggak ngelompatin video. Yang udah dicek di (1) atau belum tayang dilewati.
  const page = await listUploadsPage(youtube, uploadsPlaylistId, pageToken || null, CURSOR_VIDEOS);
  const older = page.items.filter((v) => {
    const t = Date.parse(v.publishedAt || "");
    return !recentIds.has(v.videoId) && Number.isFinite(t) && t <= nowMs;
  });
  const currentPageToken = page.nextPageToken;

  const videos = [...recent, ...older];
  if (videos.length === 0) {
    console.log("Tidak ada video ditemukan.");
    return;
  }
  console.log(`${recent.length} video terbaru + ${older.length} video lama diproses batch ini.`);

  let totalKomentarBaru = 0;

  for (const video of videos) {
    const comments = await fetchCommentsForVideo(youtube, video.videoId, channelId);
    const komentarBaru = comments.filter((c) => !existingCommentIds.has(c.commentId));

    for (const c of komentarBaru) {
      await upsertRowByKey(sheets, CONFIG.INSIGHTS_SPREADSHEET_ID, CONFIG.COMMENTS_SHEET_NAME, "Comment ID", c.commentId, [
        video.videoId,
        video.title,
        c.commentId,
        c.nama,
        c.komentar,
        c.likes,
        new Date(c.tanggal),
        c.balasan ? "Ya" : "Tidak",
        c.parentId,
        new Date(),
        c.dariChannel ? "Ya" : "Tidak",
      ]);
      existingCommentIds.add(c.commentId);
      totalKomentarBaru++;
    }

    if (komentarBaru.length > 0) {
      console.log(`  ${video.title}: ${komentarBaru.length} komentar baru.`);
    }
  }

  if (currentPageToken) {
    await setState(sheets, VIDEO_CURSOR_KEY, currentPageToken);
    console.log(`Batch selesai (${totalKomentarBaru} komentar baru dari ${videos.length} video). Lanjut run berikutnya.`);
  } else {
    await setState(sheets, VIDEO_CURSOR_KEY, "");
    console.log(`Batch selesai (${totalKomentarBaru} komentar baru). Sudah sampai video terlama - siklus reset.`);
  }
}

module.exports = { runCommentsTracker };
