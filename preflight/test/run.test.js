// Tes alur lengkap run.js pakai Sheets/Drive/Docs palsu (nggak nyentuh API asli).
const test = require("node:test");
const assert = require("node:assert");

Object.assign(process.env, {
  KALENDER_SPREADSHEET_ID: "kal", INSIGHTS_SPREADSHEET_ID: "ins", DRIVE_FOLDER_ID: "folder", DOCS_MASTER_ID: "doc",
  BUFFER_CHANNEL_ID: "buf", SP_IG_BUSINESS_ACCOUNT_ID: "igsp", GITHUB_REPOSITORY: "oqaja/ops-pipeline-core", GITHUB_TOKEN: "t",
});
const { runPreflight } = require("../src/run");

const HEADER = ["TANGGAL", "JUDUL KONTEN", "AKUN", "JENIS KONTEN", "PRODUCTION", "COVER/THUMB", "JAM UP YT", "JAM UP IG", "JAM UP TT",
  "STATUS YT", "STATUS IG", "STATUS TT", "CATATAN"];
// TANGGAL 30-Nov-2026 = serial 46356, jam 19.15 = 0.8020833
const ROWS = [
  ["30-Nov-2026", "Konten Lengkap", "SP", "Video Pendek", "✅", "", "19.15", "19.15", "19.15", "Acc", "Acc", "Acc", "catatan manual tim"],
  ["30-Nov-2026", "Konten Bolong", "NSP", "Desain", "", "", "", "19.15", "19.15", "", "Acc", "Acc", ""],
  ["30-Nov-2026", "Post Komunitas", "SP", "Desain", "✅", "", "20.00", "", "", "Acc", "", "", ""],
];
const toSerial = (r) => r.map((v, i) => (i === 0 ? 46356 : ["JAM UP YT", "JAM UP IG", "JAM UP TT"].includes(HEADER[i]) && v ? 0.8020833 : v));

function para(t) { return { paragraph: { elements: [{ textRun: { content: t + "\n" } }] } }; }
const DOC = { data: { tabs: [{ documentTab: { body: { content: [
  para("Tanggal Upload: 30/11/26"), para("Judul Konten: Konten Lengkap"), para("Caption + Hashtag:"), para("Caption oke #ShoePolice"), para("Isi Konten:"),
  para("Tanggal Upload: 30/11/26"), para("Judul Konten: Konten Bolong"), para("Caption + Hashtag:"), para("Isi Konten:"),
] } } }] } };

test("run: Acc -> Ready/Gagal, CATATAN per platform, dispatch content-ready-*, Desain YT nggak disentuh", async () => {
  const writes = [];
  const dispatches = [];
  global.fetch = async (url, init) => {
    if (String(url).includes("/dispatches")) { dispatches.push(JSON.parse(init.body)); return { status: 204, text: async () => "" }; }
    return { status: 500, headers: { get: () => null } }; // cek audio bitrate -> dilewati
  };
  const clients = {
    sheets: { spreadsheets: { values: {
      get: async (q) => ({ data: { values: [HEADER, ...(q.valueRenderOption ? ROWS.map(toSerial) : ROWS)] } }),
      batchUpdate: async (q) => { writes.push(...q.requestBody.data); return {}; },
    } } },
    drive: { files: { list: async () => ({ data: { files: [
      { id: "1", name: "Konten Lengkap.mp4", mimeType: "video/mp4", size: String(50 * 1024 * 1024) },
      { id: "2", name: "Konten Bolong 1.png", mimeType: "image/png", size: "1000" },
      { id: "3", name: "Konten Bolong 3.png", mimeType: "image/png", size: "1000" },
    ] } }) } },
    docs: { documents: { get: async () => DOC } },
  };
  process.env.EVENT_TYPE = "";
  const realNow = Date.now;
  Date.now = () => new Date("2026-11-29T03:00:00Z").getTime();
  try { await runPreflight({ clients }); } finally { Date.now = realNow; }

  const cell = (r) => writes.filter((w) => w.range.endsWith(r)).map((w) => w.values[0][0]);
  // Baris 2: lolos di 3 platform
  assert.deepStrictEqual(cell("!J2"), ["Ready"]);
  assert.deepStrictEqual(cell("!K2"), ["Ready"]);
  assert.deepStrictEqual(cell("!L2"), ["Ready"]);
  const catatan2 = cell("!M2").pop();
  assert.ok(catatan2.startsWith("catatan manual tim\n"), catatan2);
  assert.ok(/YT: Ready/.test(catatan2) && /IG: Ready/.test(catatan2) && /TT: Ready/.test(catatan2), catatan2);
  // Baris 3: gagal (PRODUCTION, slide 2 bolong, caption kosong)
  assert.deepStrictEqual(cell("!K3"), ["Gagal"]);
  assert.deepStrictEqual(cell("!L3"), ["Gagal"]);
  const catatan3 = cell("!M3").pop();
  assert.ok(/PRODUCTION/.test(catatan3) && /nomor 2/.test(catatan3) && /Caption/.test(catatan3), catatan3);
  // Baris 4: Desain di YT (post komunitas) dibiarkan Acc
  assert.deepStrictEqual(cell("!J4"), []);
  // Dispatch cuma buat platform yang punya baris Ready
  assert.deepStrictEqual(dispatches.map((d) => d.event_type).sort(), ["content-ready-ig-sp", "content-ready-tt", "content-ready-yt"]);
});

test("run: event IG NSP tetap ngecek baris IG SP (run yang antre bisa kebuang)", async () => {
  const writes = [];
  global.fetch = async (url) => (String(url).includes("/dispatches") ? { status: 204, text: async () => "" } : { status: 500, headers: { get: () => null } });
  const clients = {
    sheets: { spreadsheets: { values: {
      get: async (q) => ({ data: { values: [HEADER, ...(q.valueRenderOption ? ROWS.map(toSerial) : ROWS)] } }),
      batchUpdate: async (q) => { writes.push(...q.requestBody.data); return {}; },
    } } },
    drive: { files: { list: async () => ({ data: { files: [{ id: "1", name: "Konten Lengkap.mp4", mimeType: "video/mp4", size: String(50 * 1024 * 1024) }] } }) } },
    docs: { documents: { get: async () => DOC } },
  };
  process.env.EVENT_TYPE = "content-acc-ig-nsp";
  const realNow = Date.now;
  Date.now = () => new Date("2026-11-29T03:00:00Z").getTime();
  try { await runPreflight({ clients }); } finally { Date.now = realNow; process.env.EVENT_TYPE = ""; }
  // Baris 2 = IG akun SP -> tetap diproses walau pemicunya event NSP
  assert.deepStrictEqual(writes.filter((w) => w.range.endsWith("!K2")).map((w) => w.values[0][0]), ["Ready"]);
});
