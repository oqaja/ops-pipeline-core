let cachedUploadsPlaylistId = null;
let cachedChannelId = null;

async function getChannelInfo(youtube) {
  if (cachedUploadsPlaylistId && cachedChannelId) {
    return { uploadsPlaylistId: cachedUploadsPlaylistId, channelId: cachedChannelId };
  }
  const res = await youtube.channels.list({ part: ["contentDetails", "id"], mine: true });
  const channel = res.data.items && res.data.items[0];
  if (!channel) throw new Error("Channel tidak ditemukan (cek OAuth akun yang login).");
  cachedUploadsPlaylistId = channel.contentDetails.relatedPlaylists.uploads;
  cachedChannelId = channel.id;
  return { uploadsPlaylistId: cachedUploadsPlaylistId, channelId: cachedChannelId };
}

async function listUploadsPage(youtube, uploadsPlaylistId, pageToken, maxResults = 50) {
  const res = await youtube.playlistItems.list({
    part: ["snippet", "contentDetails"],
    playlistId: uploadsPlaylistId,
    maxResults,
    pageToken: pageToken || undefined,
  });
  const items = (res.data.items || []).map((item) => ({
    videoId: item.contentDetails.videoId,
    title: item.snippet.title,
    publishedAt: item.contentDetails.videoPublishedAt,
    addedAt: item.snippet.publishedAt, // kapan video masuk ke daftar upload channel (~ waktu upload)
  }));
  return { items, nextPageToken: res.data.nextPageToken || null };
}

/**
 * Cari video yang BARU diupload ke channel ini dengan judul yang sama persis (huruf besar/kecil diabaikan).
 * Dipakai sebelum upload supaya run yang sempat terputus nggak bikin video dobel.
 * Cuma cek 50 upload terakhir yang masuk setelah `sinceMs`. Biaya: 2 unit kuota (channels.list + playlistItems.list).
 */
async function findRecentUploadByTitle(youtube, title, sinceMs) {
  const norm = (x) => String(x || "").trim().toLowerCase();
  const target = norm(title);
  if (!target) return null;
  const { uploadsPlaylistId } = await getChannelInfo(youtube);
  const { items } = await listUploadsPage(youtube, uploadsPlaylistId, null, 50);
  return (
    items.find((it) => {
      if (norm(it.title) !== target) return false;
      if (!sinceMs) return true;
      const added = Date.parse(it.addedAt || "");
      return Number.isFinite(added) && added >= sinceMs;
    }) || null
  );
}

async function getChannelStatistics(youtube) {
  const res = await youtube.channels.list({ part: ["statistics", "snippet"], mine: true });
  const channel = res.data.items && res.data.items[0];
  if (!channel) throw new Error("Channel tidak ditemukan.");
  return {
    title: channel.snippet.title,
    subscriberCount: channel.statistics.subscriberCount,
    viewCount: channel.statistics.viewCount,
    videoCount: channel.statistics.videoCount,
  };
}

function parseISO8601Duration(iso) {
  const match = (iso || "").match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return 0;
  const hours = parseInt(match[1] || "0", 10);
  const minutes = parseInt(match[2] || "0", 10);
  const seconds = parseInt(match[3] || "0", 10);
  return hours * 3600 + minutes * 60 + seconds;
}

/** Berhenti (error) kalau token YouTube nyambung ke channel lain. Dipanggil SEBELUM nulis apa pun ke sheet. */
async function assertExpectedChannel(youtube, expectedTitle) {
  const { title } = await getChannelStatistics(youtube);
  const norm = (x) => String(x || "").trim().toLowerCase();
  if (norm(title) !== norm(expectedTitle)) {
    throw new Error(
      `Token YouTube nyambung ke channel "${title}", bukan "${expectedTitle}". Run dihentikan sebelum upload atau nulis apa pun. ` +
      "Generate ulang SP_YT_REFRESH_TOKEN dan pilih channel yang benar."
    );
  }
}

/** Pemilik + judul + tanggal tayang per video ID (boleh > 50). ID yang nggak ada di hasil = dihapus/di-private. */
async function getVideoOwners(youtube, videoIds) {
  const map = {};
  for (let i = 0; i < videoIds.length; i += 50) {
    const res = await youtube.videos.list({ part: ["snippet"], id: videoIds.slice(i, i + 50), maxResults: 50 });
    for (const item of res.data.items || []) {
      map[item.id] = {
        channelId: item.snippet.channelId,
        channelTitle: item.snippet.channelTitle,
        title: item.snippet.title,
        publishedAt: item.snippet.publishedAt,
      };
    }
  }
  return map;
}

/** Ambil durasi untuk sampai 50 video ID sekaligus. */
async function getVideoDetails(youtube, videoIds) {
  if (videoIds.length === 0) return {};

  const res = await youtube.videos.list({
    part: ["contentDetails"],
    id: videoIds,
  });

  const map = {};
  for (const item of res.data.items || []) {
    map[item.id] = { durationSeconds: parseISO8601Duration(item.contentDetails.duration) };
  }
  return map;
}

module.exports = { getChannelInfo, listUploadsPage, findRecentUploadByTitle, getChannelStatistics, getVideoDetails, getVideoOwners, assertExpectedChannel, parseISO8601Duration };
