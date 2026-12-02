/**
 * run.js
 * Alur preflight:
 *   1. Baca KALENDER KONTEN, ambil baris yang STATUS <platform>-nya "Acc".
 *   2. Cek kelengkapan: sheet (rules.cekSheet), file di SIAP UPLOAD (rules.cekFile),
 *      caption di BRIEF 2026 (rules.cekDocs), plus validasi file IG (audio bitrate, ukuran foto).
 *   3. Lolos  -> STATUS jadi "Ready", baris "<PF>: Ready ..." di CATATAN.
 *      Kurang -> STATUS jadi "Gagal", baris "<PF>: Gagal cek kelengkapan - ..." di CATATAN.
 *   4. Colek uploader platform yang dapet baris Ready (repository_dispatch content-ready-*).
 *
 * Error teknis (Drive/Docs/Sheets API lagi error) BUKAN alasan buat nandain Gagal:
 * run-nya dibikin gagal aja, status tetap Acc, dan dicoba lagi sama penyapu berikutnya.
 */

const { google } = require("googleapis");
const rules = require("./rules");
const { gabungCatatanPlatform } = require("./catatan");

const SHEET_NAME = "KALENDER KONTEN";
const STATUS_READY = "Ready";
const STATUS_GAGAL = "Gagal";

const EVENT_TARGET = {
  "content-acc-tt": [{ platform: "TT" }],
  "content-acc-yt": [{ platform: "YT" }],
  "content-acc-ig-sp": [{ platform: "IG", akun: "SP" }],
  "content-acc-ig-nsp": [{ platform: "IG", akun: "NSP" }],
  "content-acc-ig-fp": [{ platform: "IG", akun: "FP" }],
};
const SEMUA_TARGET = [{ platform: "TT" }, { platform: "YT" }, { platform: "IG" }];

const READY_EVENT = {
  TT: () => "content-ready-tt",
  YT: () => "content-ready-yt",
  IG: (akun) => `content-ready-ig-${akun.toLowerCase()}`,
};

function env(name, wajib = true) {
  const v = process.env[name];
  if (wajib && !v) throw new Error(`Environment variable '${name}' belum di-set.`);
  return v || "";
}

function colLetter(idx0) {
  let s = "";
  let n = idx0 + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

async function getClients() {
  const credentials = JSON.parse(env("GOOGLE_SERVICE_ACCOUNT_KEY"));
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: [
      "https://www.googleapis.com/auth/spreadsheets",
      "https://www.googleapis.com/auth/documents.readonly",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
  });
  const client = await auth.getClient();
  return {
    sheets: google.sheets({ version: "v4", auth: client }),
    docs: google.docs({ version: "v1", auth: client }),
    drive: google.drive({ version: "v3", auth: client }),
  };
}

/** Baca sheet 2x: teks tampilan (dipakai parser TikTok & cek teks) dan serial (parser IG/YT). */
async function bacaKalender(sheets, spreadsheetId) {
  const range = `'${SHEET_NAME}'`;
  const [fmt, raw] = await Promise.all([
    sheets.spreadsheets.values.get({ spreadsheetId, range }),
    sheets.spreadsheets.values.get({
      spreadsheetId,
      range,
      valueRenderOption: "UNFORMATTED_VALUE",
      dateTimeRenderOption: "SERIAL_NUMBER",
    }),
  ]);
  const gridF = fmt.data.values || [];
  const gridS = raw.data.values || [];
  const header = (gridF[0] || []).map((h) => String(h || "").trim());
  const idx = {};
  header.forEach((h, i) => {
    if (h && idx[h] === undefined) idx[h] = i;
  });
  const rows = [];
  for (let i = 1; i < gridF.length; i++) {
    const rowF = {};
    const rowS = {};
    header.forEach((h, c) => {
      if (!h) return;
      rowF[h] = (gridF[i] || [])[c] ?? "";
      rowS[h] = (gridS[i] || [])[c] ?? "";
    });
    rows.push({ nomor: i + 1, rowF, rowS });
  }
  return { idx, rows };
}

async function listSiapUpload(drive, folderId) {
  const files = [];
  let pageToken;
  do {
    const res = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: "nextPageToken, files(id, name, mimeType, size)",
      pageSize: 1000,
      pageToken,
    });
    files.push(...(res.data.files || []));
    pageToken = res.data.nextPageToken;
  } while (pageToken);
  return files;
}

/** Ambil Docs Master sekali, lalu sajikan ke pembaca TikTok & IG lewat objek "docs" palsu. */
async function bukaDocsSekali(docs, documentId) {
  const res = await docs.documents.get({ documentId, includeTabsContent: true });
  return { documents: { get: async () => res } };
}

/**
 * Semua run ngecek SEMUA platform & akun, apa pun event-nya.
 * Alasannya: GitHub cuma nyimpen 1 run yang antre per grup concurrency. Kalau Acc diklik
 * beruntun (misal IG SP lalu IG NSP), run content-acc-ig-sp yang lagi antre dibatalin dan
 * cuma run terakhir yang jalan. Dulu run itu cuma ngecek target event-nya sendiri, jadi baris
 * IG SP nggak pernah kecek. Sekarang run mana pun yang lolos antrean ngecek semuanya.
 * EVENT_TARGET cuma dipakai buat log.
 */
function pilihTarget() {
  return SEMUA_TARGET;
}

function isPaksa(row) {
  const r = parseInt(String(process.env.FORCE_ROW || "").trim(), 10);
  if (!(r >= 2) || row.nomor !== r) return false;
  return String(row.rowF["JUDUL KONTEN"] || "").trim() === String(process.env.FORCE_TITLE || "").trim();
}

async function kirimDispatch(eventType, clientPayload) {
  const repo = env("GITHUB_REPOSITORY");
  const res = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env("GITHUB_TOKEN")}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ event_type: eventType, client_payload: clientPayload || {} }),
  });
  if (res.status !== 204) throw new Error(`Dispatch ${eventType} gagal: HTTP ${res.status} ${await res.text()}`);
}

async function runPreflight(opts = {}) {
  const dryRun = String(process.env.PREFLIGHT_DRY_RUN || "").toLowerCase() === "true";
  const eventType = process.env.EVENT_TYPE || "";
  const spreadsheetId = env("KALENDER_SPREADSHEET_ID");
  const now = new Date(Date.now());
  const targets = pilihTarget();

  const pemicu = EVENT_TARGET[eventType] ? eventType : "(sapuan)";
  console.log(`Preflight cek kelengkapan | pemicu: ${pemicu} | ngecek semua platform & akun${dryRun ? " | SIMULASI (nggak nulis apa-apa)" : ""}`);

  const { sheets, docs, drive } = opts.clients || (await getClients());
  const { idx, rows } = await bacaKalender(sheets, spreadsheetId);
  for (const kol of ["JUDUL KONTEN", "JENIS KONTEN", "PRODUCTION", "TANGGAL", "CATATAN", "AKUN"]) {
    if (idx[kol] === undefined) throw new Error(`Kolom '${kol}' nggak ketemu di header ${SHEET_NAME}.`);
  }

  // 1. Kumpulin pasangan (baris, platform) yang perlu dicek
  const antrean = [];
  for (const row of rows) {
    for (const t of targets) {
      const def = rules.PLATFORM[t.platform];
      if (idx[def.statusCol] === undefined) continue;
      const p = rules.perluDicek(t.platform, row.rowF);
      if (!p.cek) {
        if (p.alasan !== "status bukan Acc") console.log(`  [lewati] baris ${row.nomor} ${t.platform}: ${p.alasan}`);
        continue;
      }
      if (t.platform === "IG" && t.akun && String(row.rowF["AKUN"] || "").trim().toUpperCase() !== t.akun) continue;
      antrean.push({ row, platform: t.platform });
    }
  }

  if (antrean.length === 0) {
    console.log("Nggak ada baris Acc yang perlu dicek.");
    return;
  }
  console.log(`${antrean.length} pasangan baris-platform dicek.`);

  // 2. Ambil isi Drive & Docs sekali buat semua baris
  const files = await listSiapUpload(drive, env("DRIVE_FOLDER_ID"));
  const docsSekali = await bukaDocsSekali(docs, env("DOCS_MASTER_ID"));
  const { cariKontenDiDocsMaster } = require("../../sp-tiktok/src/lib/docsReader");
  const igDocs = require("../../sp-instagram/src/lib/docsReader");
  const igDrive = require("../../sp-instagram/src/lib/driveFinder");
  igDocs.clearDocsCache();

  const catatanBaris = new Map(); // nomor baris -> isi CATATAN terbaru (biar 2 platform di baris sama nggak saling timpa)
  const updates = [];
  const readyPerEvent = new Map(); // event -> { paksa payload | null }
  let nReady = 0;
  let nGagal = 0;

  for (const { row, platform } of antrean) {
    const def = rules.PLATFORM[platform];
    const judul = String(row.rowF["JUDUL KONTEN"] || "").trim();
    const paksa = isPaksa(row);

    const masalah = [];
    const hasilSheet = rules.cekSheet(platform, row.rowF, row.rowS, now, paksa);
    masalah.push(...hasilSheet.masalah);
    const hasilFile = rules.cekFile(platform, row.rowF, files);
    masalah.push(...hasilFile.masalah);

    const blok = judul ? await cariKontenDiDocsMaster(docsSekali, judul) : null;
    const captionIG = platform === "IG" && judul ? await igDocs.getCaptionFromDocs(docsSekali, judul) : null;
    masalah.push(...rules.cekDocs(platform, row.rowF, { blok, captionIG }).masalah);

    if (platform === "IG" && masalah.length === 0) {
      for (const f of hasilFile.igPerluValidasi) {
        const err = await igDrive.validateFile({
          fileId: f.id,
          fileName: f.name,
          mimeType: f.mimeType,
          isVideo: String(f.mimeType || "").indexOf("video/") === 0,
          fileSizeBytes: f.size ? parseInt(f.size, 10) : 0,
          directUrl: igDrive.getSafeDriveUrl(f.id),
        });
        if (err) masalah.push(err);
      }
    }

    const waktu = rules.formatWib(now);
    const lolos = masalah.length === 0;
    const statusBaru = lolos ? STATUS_READY : STATUS_GAGAL;
    const pesan = lolos
      ? `Ready, lolos cek kelengkapan (${waktu})${paksa ? " - upload sekarang" : hasilSheet.telat ? ` - jadwal ${rules.formatWib(hasilSheet.jadwal)} udah lewat, diupload secepatnya` : ""}`
      : `Gagal cek kelengkapan (${waktu}) - ${masalah.join("; ")}`;

    const catatanLama = catatanBaris.has(row.nomor) ? catatanBaris.get(row.nomor) : row.rowF["CATATAN"];
    const catatanBaru = gabungCatatanPlatform(catatanLama, platform, pesan);
    catatanBaris.set(row.nomor, catatanBaru);

    updates.push({ range: `'${SHEET_NAME}'!${colLetter(idx[def.statusCol])}${row.nomor}`, values: [[statusBaru]] });
    updates.push({ range: `'${SHEET_NAME}'!${colLetter(idx["CATATAN"])}${row.nomor}`, values: [[catatanBaru]] });

    console.log(`  [${lolos ? "READY" : "GAGAL"}] baris ${row.nomor} ${platform} '${judul}'${lolos ? "" : " -> " + masalah.join("; ")}`);

    if (lolos) {
      nReady++;
      const ev = READY_EVENT[platform](String(row.rowF["AKUN"] || "").trim());
      const sebelumnya = readyPerEvent.get(ev) || null;
      readyPerEvent.set(ev, paksa ? { row: String(row.nomor), title: judul, from: "preflight" } : sebelumnya);
    } else {
      nGagal++;
    }
  }

  console.log(`Hasil: ${nReady} Ready, ${nGagal} Gagal.`);
  if (dryRun) {
    console.log("SIMULASI: sheet nggak diubah, uploader nggak dicolek.");
    return;
  }

  // 3. Tulis status + catatan sekaligus
  // Kolom CATATAN ditimpa berdasar isi saat dibaca di awal run; jeda baca-tulisnya cuma hitungan detik.
  for (let i = 0; i < updates.length; i += 400) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: { valueInputOption: "RAW", data: updates.slice(i, i + 400) },
    });
  }

  // 4. Colek uploader yang punya baris Ready
  for (const [ev, payload] of readyPerEvent) {
    await kirimDispatch(ev, payload);
    console.log(`  Dispatch ${ev}${payload ? ` (upload sekarang baris ${payload.row})` : ""}`);
  }
}

module.exports = { runPreflight, pilihTarget, isPaksa, colLetter, READY_EVENT };
