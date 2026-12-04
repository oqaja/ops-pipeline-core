// Tambah baris jadwal affiliate untuk akun DFM/FAP/MT dari data/jadwal-3akun-des.json (sekali jalan).
// - Tiap baris baru milik SATU akun (status akun lain = "Skip"), jadi judul & jadwal bisa beda per akun.
// - Baris lama (NO 1..212): STATUS DFM/FAP/MT yang masih "Belum"/kosong dan belum punya VIDEO ID -> "Skip",
//   supaya 3 akun ini tidak ikut mengunggah klip SP dengan metadata/jadwal yang sama.
// - Kolom D (PUBLISH AT) adalah ARRAYFORMULA: tidak pernah ditulis.
// Env: DRY_RUN=true untuk cek saja.
(async () => {
  const dryRun = String(process.env.DRY_RUN || "false").toLowerCase() === "true";
  const data = require("../data/jadwal-3akun-des.json");
  const { CONFIG } = require("../src/lib/config");
  const { getGoogleAuthClients } = require("../src/lib/googleAuth");
  const { readSheetAsObjects } = require("../src/lib/sheetsHelper");
  const { combineDateAndTime } = require("../src/lib/dateUtils");
  const spreadsheetId = process.env.AFFILIATE_SPREADSHEET_ID || CONFIG.KALENDER_SPREADSHEET_ID;
  const sheetName = process.env.AFFILIATE_SHEET_NAME || "UPLOAD AFFILIATE NOV";
  const { sheets } = await getGoogleAuthClients();

  const { headers, rows } = await readSheetAsObjects(sheets, spreadsheetId, sheetName);
  const col = (name) => {
    const i = headers.indexOf(name);
    if (i < 0) throw new Error(`Kolom '${name}' tidak ada.`);
    return i + 1;
  };
  const L = (n) => { let s = ""; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

  if (String(process.env.FIX_JAM || "").toLowerCase() === "true") {
    const byNo = new Map(rows.map((r) => [parseInt(r["NO"], 10), r]));
    const first = byNo.get(data[0].no)._rowNumber;
    const vals = data.map((r) => [r.jam]);
    if (!dryRun) {
      await sheets.spreadsheets.values.update({ spreadsheetId, range: `'${sheetName}'!${L(col("JAM (WIB)"))}${first}:${L(col("JAM (WIB)"))}${first + data.length - 1}`, valueInputOption: "RAW", requestBody: { values: vals } });
    }
    const after2 = await readSheetAsObjects(sheets, spreadsheetId, sheetName);
    let bad2 = 0;
    for (const x of data) {
      const r = after2.rows.find((q) => parseInt(q["NO"], 10) === x.no);
      const d = combineDateAndTime(r["TANGGAL"], r["JAM (WIB)"], CONFIG.TIMEZONE);
      const wib = d ? new Date(d.getTime() + 7 * 3600 * 1000) : null;
      const got = wib ? `${wib.getUTCHours()}.${String(wib.getUTCMinutes()).padStart(2, "0")}` : "null";
      const want = `${parseInt(x.jam.split(".")[0], 10)}.${x.jam.split(".")[1]}`;
      const tg = wib ? `${wib.getUTCDate()}-${wib.getUTCMonth() + 1}` : "";
      if (got !== want || tg !== `${x.tanggal.split("-")[0]}-12`) { bad2++; console.log(`SALAH NO ${x.no}: sheet=${r["TANGGAL"]} ${r["JAM (WIB)"]} terbaca ${tg} ${got}, harusnya ${x.tanggal} ${x.jam}`); }
    }
    console.log(`FIX_JAM selesai${dryRun ? " (DRY RUN)" : ""}. Baris salah: ${bad2} dari ${data.length}.`);
    return;
  }

  const maxNo = Math.max(...rows.map((r) => parseInt(r["NO"], 10) || 0));
  const lastRow = rows.length + 1; // header di baris 1
  console.log(`Sheet: ${rows.length} baris data, NO terakhir ${maxNo}, baris terakhir ${lastRow}. Baris baru: ${data.length} (NO ${data[0].no}..${data[data.length - 1].no}).`);
  if (maxNo >= data[0].no) throw new Error(`NO ${data[0].no} sudah ada di sheet - berhenti supaya tidak dobel.`);
  const startRow = lastRow + 1;
  const endRow = startRow + data.length - 1;

  const seg1 = data.map((r) => [r.no, r.tanggal, r.jam]); // A:C
  const names2 = ["FOLDER", "NO KLIP", "JUDUL", "BRAND", "KATEGORI", "DRIVE FILE ID", "LINK DRIVE", "STATUS SP", "VIDEO ID SP",
    "STATUS DFM", "VIDEO ID DFM", "STATUS FAP", "VIDEO ID FAP", "STATUS MT", "VIDEO ID MT", "CATATAN"];
  const c2a = col(names2[0]), c2b = col(names2[names2.length - 1]);
  if (c2b - c2a + 1 !== names2.length) throw new Error("Urutan kolom E..T tidak sesuai harapan.");
  names2.forEach((n, i) => { if (col(n) !== c2a + i) throw new Error(`Kolom ${n} tidak di posisi yang diharapkan.`); });
  const seg2 = data.map((r) => [r.folder, r.klip, r.judul, r.brand, r.kategori, r.fileId, r.link,
    r.status.SP, "", r.status.DFM, "", r.status.FAP, "", r.status.MT, "", r.catatan]);

  // Skip untuk baris lama
  const skipPlan = {};
  for (const akun of ["DFM", "FAP", "MT"]) {
    const cs = col(`STATUS ${akun}`), cv = col(`VIDEO ID ${akun}`);
    let n = 0;
    const vals = rows.map((r) => {
      const st = String(r[`STATUS ${akun}`] || "").trim();
      const vid = String(r[`VIDEO ID ${akun}`] || "").trim();
      if ((st === "Belum" || st === "") && !vid) { n++; return ["Skip"]; }
      return [r[`STATUS ${akun}`]];
    });
    skipPlan[akun] = { col: cs, vals, n };
    console.log(`Baris lama ${akun}: ${n} baris diubah ke Skip.`);
  }
  if (dryRun) { console.log("DRY RUN - tidak menulis apa pun."); return; }

  // Grid sheet cuma sebesar baris terakhir: tambah baris kosong dulu kalau kurang.
  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets.properties" });
  const prop = meta.data.sheets.map((x) => x.properties).find((x) => x.title === sheetName);
  if (prop.gridProperties.rowCount < endRow) {
    const add = endRow - prop.gridProperties.rowCount;
    await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: [{ appendDimension: { sheetId: prop.sheetId, dimension: "ROWS", length: add } }] } });
    console.log(`Grid ditambah ${add} baris (jadi ${endRow}).`);
  }
  const w = (range, values) => sheets.spreadsheets.values.update({ spreadsheetId, range: `'${sheetName}'!${range}`, valueInputOption: "USER_ENTERED", requestBody: { values } });
  await w(`A${startRow}:C${endRow}`, seg1);
  await w(`${L(c2a)}${startRow}:${L(c2b)}${endRow}`, seg2);
  for (const akun of Object.keys(skipPlan)) {
    const p = skipPlan[akun];
    await w(`${L(p.col)}2:${L(p.col)}${rows.length + 1}`, p.vals);
  }
  console.log(`Ditulis: baris ${startRow}..${endRow}.`);

  // Verifikasi: baca ulang & cek jadwal terbaca benar
  const after = await readSheetAsObjects(sheets, spreadsheetId, sheetName);
  const fresh = after.rows.filter((r) => (parseInt(r["NO"], 10) || 0) >= data[0].no);
  let bad = 0;
  for (const r of fresh) {
    const d = combineDateAndTime(r["TANGGAL"], r["JAM (WIB)"], CONFIG.TIMEZONE);
    if (!d || isNaN(d.getTime())) { bad++; console.log(`Jadwal tidak terbaca: NO ${r["NO"]} ${r["TANGGAL"]} ${r["JAM (WIB)"]}`); }
  }
  const sample = fresh.slice(0, 3).map((r) => `${r["NO"]}|${combineDateAndTime(r["TANGGAL"], r["JAM (WIB)"], CONFIG.TIMEZONE).toISOString()}|${r["PUBLISH AT (UTC, otomatis)"]}`);
  console.log(`Verifikasi: ${fresh.length} baris baru terbaca, ${bad} jadwal tidak valid. Contoh: ${sample.join(" ; ")}`);
  const noPub = fresh.filter((r) => !String(r["PUBLISH AT (UTC, otomatis)"] || "").trim()).length;
  console.log(`Kolom PUBLISH AT kosong di ${noPub} baris baru.`);
})().catch((e) => { console.error("FATAL ERROR:", e); process.exit(1); });
