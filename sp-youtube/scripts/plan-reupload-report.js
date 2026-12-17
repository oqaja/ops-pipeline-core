// Laporan ringkas per klip (unik per DRIVE FILE ID): judul-judul lama, views per akun, skor re-upload.
// Dipakai buat memilih klip re-upload. Cuma baca, tidak menulis apa-apa.
(async () => {
  const { CONFIG } = require("../src/lib/config");
  const { getGoogleAuthClients } = require("../src/lib/googleAuth");
  const { readSheetAsObjects } = require("../src/lib/sheetsHelper");
  const spreadsheetId = process.env.AFFILIATE_SPREADSHEET_ID || CONFIG.KALENDER_SPREADSHEET_ID;
  const sheetName = process.env.AFFILIATE_SHEET_NAME || "UPLOAD AFFILIATE NOV";
  const { sheets } = await getGoogleAuthClients();
  const { rows } = await readSheetAsObjects(sheets, spreadsheetId, sheetName);
  const num = (v) => { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };
  const clips = new Map();
  for (const r of rows) {
    const fid = String(r["DRIVE FILE ID"] || "").trim();
    if (!fid) continue;
    if (!clips.has(fid)) clips.set(fid, { fid, nos: [], judul: [], brand: String(r["BRAND"] || ""), kat: String(r["KATEGORI"] || ""), folder: r["FOLDER"], klip: r["NO KLIP"], views: { SP: 0, DFM: 0, FAP: 0, MT: 0 }, pct: [], skor: 0 });
    const c = clips.get(fid);
    c.nos.push(r["NO"]); c.judul.push(String(r["JUDUL"] || "").trim());
    if (!c.brand && r["BRAND"]) c.brand = String(r["BRAND"]);
    for (const a of ["SP", "DFM", "FAP", "MT"]) {
      c.views[a] += num(r[`VIEWS ${a}`]);
      const p = num(r[`AVG VIEW % ${a}`]); if (p) c.pct.push(p);
    }
    c.skor = Math.max(c.skor, num(r["SKOR RE-UPLOAD"]));
  }
  const list = [...clips.values()].map((c) => ({ ...c, total: Object.values(c.views).reduce((a, b) => a + b, 0), pct: c.pct.length ? Math.round(c.pct.reduce((a, b) => a + b, 0) / c.pct.length) : 0 }));
  list.sort((a, b) => b.skor - a.skor || b.total - a.total);
  console.log(`KLIP UNIK: ${list.length}`);
  list.forEach((c, i) => {
    console.log(`R${i + 1}|NO ${c.nos.join(",")}|${c.folder}/${c.klip}|${c.brand}|${c.kat}|skor=${c.skor}|tot=${c.total}|SP=${c.views.SP} DFM=${c.views.DFM} FAP=${c.views.FAP} MT=${c.views.MT}|pct=${c.pct}|${c.judul[0]}`);
  });
})().catch((e) => { console.error("FATAL ERROR:", e); process.exit(1); });
