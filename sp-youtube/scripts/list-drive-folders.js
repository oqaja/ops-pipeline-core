// Read-only: cetak daftar video (id | nama | folder) di beberapa folder Drive ke log.
// Dipakai untuk menyiapkan jadwal affiliate (cari klip yang belum terpakai + ID klip baru).
// Env: FOLDER_IDS = "id1,id2,..." , GOOGLE_SERVICE_ACCOUNT_KEY
const { getGoogleAuthClients } = require("../src/lib/googleAuth");

async function listFolder(drive, folderId) {
  const out = [];
  let pageToken;
  do {
    const res = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: "nextPageToken, files(id, name, mimeType, size, md5Checksum)",
      pageSize: 200,
      pageToken,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    out.push(...(res.data.files || []));
    pageToken = res.data.nextPageToken;
  } while (pageToken);
  return out;
}

(async () => {
  const ids = String(process.env.FOLDER_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!ids.length) throw new Error("FOLDER_IDS kosong.");
  const { drive } = await getGoogleAuthClients();
  for (const folderId of ids) {
    const meta = await drive.files.get({ fileId: folderId, fields: "name", supportsAllDrives: true });
    const files = (await listFolder(drive, folderId)).filter((f) => String(f.mimeType).startsWith("video/"));
    console.log(`### FOLDER ${meta.data.name} (${folderId}) - ${files.length} video`);
    for (const f of files) console.log(`ROW|${meta.data.name}|${f.id}|${f.name}|${f.size}|${f.md5Checksum}`);
  }
})().catch((e) => {
  console.error("GAGAL:", e.message);
  process.exit(1);
});
