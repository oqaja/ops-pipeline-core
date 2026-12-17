// Tulis rencana re-upload (data/plan-reupload-des2.json) sebagai baris baru di tab affiliate.
// Tiap entri: salin FOLDER/NO KLIP/BRAND/KATEGORI/DRIVE FILE ID dari baris sumber (kolom NO = srcNo),
// pakai judul + deskripsi + jadwal baru. STATUS akun tujuan = Belum, akun lain = Skip.
// JANGAN menulis kolom rumus (PUBLISH AT, LINK DRIVE). Env: DRY_RUN (default true), PLAN_FILE.
(async () => {
  const dryRun = String(process.env.DRY_RUN || "true").toLowerCase() !== "false";
  const planFile = process.env.PLAN_FILE || "data/plan-reupload-des2.json";
  const plan = require("../" + planFile);
  console.log(`Apply plan ${planFile} - ${plan.length} entri - dryRun=${dryRun}`);

  const { CONFIG } = require("../src/lib/config");
  const { getGoogleAuthClients } = require("../src/lib/googleAuth");
  const { readSheetAsObjects, getHeaderColumnMap, columnNumberToLetter } = require("../src/lib/sheetsHelper");

  const spreadsheetId = process.env.AFFILIATE_SPREADSHEET_ID || CONFIG.KALENDER_SPREADSHEET_ID;
  const sheetName = process.env.AFFILIATE_SHEET_NAME || "UPLOAD AFFILIATE NOV";
  const { sheets } = await getGoogleAuthClients();
  const { rows } = await readSheetAsObjects(sheets, spreadsheetId, sheetName);
  let headerMap = await getHeaderColumnMap(sheets, spreadsheetId, sheetName);
  for (const c of ["NO", "TANGGAL", "JAM (WIB)", "JUDUL", "FOLDER", "NO KLIP", "BRAND", "KATEGORI", "DRIVE FILE ID", "CATATAN", "STATUS SP", "STATUS DFM", "STATUS FAP", "STATUS MT"]) {
    if (!headerMap[c]) throw new Error(`Kolom '${c}' tidak ada.`);
  }

  // Guard anti-dobel: kalau judul rencana sudah ada di sheet, berhenti.
  const existing = new Set(rows.map((r) => String(r["JUDUL"] || "").trim().toLowerCase()).filter(Boolean));
  const dups = plan.filter((p) => existing.has(p.judul.trim().toLowerCase()));
  if (dups.length) {
    console.log(`BERHENTI: ${dups.length} judul rencana sudah ada di sheet (kemungkinan sudah pernah ditulis / bentrok):`);
    dups.slice(0, 15).forEach((d) => console.log(`  - ${d.judul}`));
    process.exit(dryRun ? 0 : 1);
  }
  const bySrc = new Map(rows.map((r) => [parseInt(String(r["NO"]), 10), r]));
  const missing = plan.filter((p) => !bySrc.has(p.srcNo) || !String(bySrc.get(p.srcNo)["DRIVE FILE ID"] || "").trim());
  if (missing.length) throw new Error(`Baris sumber tidak ketemu / DRIVE FILE ID kosong untuk NO: ${missing.map((m) => m.srcNo).join(", ")}`);
  const long = plan.filter((p) => (p.judul + " #shorts").length > CONFIG.MAX_TITLE_LENGTH);
  if (long.length) throw new Error(`Judul terlalu panjang: ${long.map((l) => l.judul).join(" | ")}`);

  // Urut kronologis (tanggal, jam, akun) biar NO rapi.
  const BUL = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, Mei: 5, Jun: 6, Jul: 7, Agu: 8, Sep: 9, Okt: 10, Nov: 11, Des: 12 };
  const key = (p) => { const [d, m, y] = p.tanggal.split("-"); const [hh, mm] = p.jam.split("."); return y * 1e8 + BUL[m] * 1e6 + d * 1e4 + hh * 100 + Number(mm); };
  const sorted = plan.slice().sort((a, b) => key(a) - key(b) || a.akun.localeCompare(b.akun));

  const lastRowNumber = Math.max(...rows.map((r) => r._rowNumber));
  const maxNo = Math.max(...rows.map((r) => parseInt(String(r["NO"]), 10) || 0));
  console.log(`Baris terakhir sheet=${lastRowNumber}, NO terakhir=${maxNo}. Baris baru: NO ${maxNo + 1}..${maxNo + sorted.length}.`);
  console.log(`Contoh: ${sorted[0].akun} ${sorted[0].tanggal} ${sorted[0].jam} "${sorted[0].judul}" <- NO ${sorted[0].srcNo}`);
  const perAkunDay = {};
  for (const p of sorted) perAkunDay[`${p.akun} ${p.tanggal}`] = (perAkunDay[`${p.akun} ${p.tanggal}`] || 0) + 1;
  console.log("Per hari: " + Object.entries(perAkunDay).map(([k, v]) => `${k}=${v}`).join(" | "));
  if (dryRun) { console.log("DRY RUN - tidak ada yang ditulis."); return; }

  // Pastikan kolom DESKRIPSI ada (taruh di kolom kosong pertama setelah header terakhir) & grid cukup.
  const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets(properties(sheetId,title,gridProperties))" });
  const sheet = meta.data.sheets.find((s) => s.properties.title === sheetName).properties;
  const needRows = lastRowNumber + sorted.length;
  const requests = [];
  if (sheet.gridProperties.rowCount < needRows) requests.push({ appendDimension: { sheetId: sheet.sheetId, dimension: "ROWS", length: needRows - sheet.gridProperties.rowCount } });
  let colDesk = headerMap["DESKRIPSI"];
  if (!colDesk) {
    colDesk = Math.max(...Object.values(headerMap)) + 1;
    if (sheet.gridProperties.columnCount < colDesk) requests.push({ appendDimension: { sheetId: sheet.sheetId, dimension: "COLUMNS", length: colDesk - sheet.gridProperties.columnCount } });
  }
  if (requests.length) await sheets.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } });
  if (!headerMap["DESKRIPSI"]) {
    await sheets.spreadsheets.values.update({ spreadsheetId, range: `'${sheetName}'!${columnNumberToLetter(colDesk)}1`, valueInputOption: "RAW", requestBody: { values: [["DESKRIPSI"]] } });
    console.log(`Kolom DESKRIPSI dibuat di ${columnNumberToLetter(colDesk)}1.`);
  }

  const L = (name) => columnNumberToLetter(headerMap[name]);
  const rawData = [], userData = [];
  sorted.forEach((p, i) => {
    const rn = lastRowNumber + 1 + i;
    const src = bySrc.get(p.srcNo);
    const cell = (name, v, raw) => (raw ? rawData : userData).push({ range: `'${sheetName}'!${L(name)}${rn}`, values: [[v]] });
    cell("NO", maxNo + 1 + i);
    cell("TANGGAL", p.tanggal);
    cell("JAM (WIB)", p.jam, true);
    cell("FOLDER", src["FOLDER"] ?? "", true);
    cell("NO KLIP", src["NO KLIP"] ?? "", true);
    cell("JUDUL", p.judul, true);
    cell("BRAND", src["BRAND"] ?? "", true);
    cell("KATEGORI", src["KATEGORI"] ?? "", true);
    cell("DRIVE FILE ID", String(src["DRIVE FILE ID"]).trim(), true);
    for (const a of ["SP", "DFM", "FAP", "MT"]) cell(`STATUS ${a}`, a === p.akun ? "Belum" : "Skip", true);
    cell("CATATAN", `Re-upload batch Des-2 dari NO ${p.srcNo} - metadata baru untuk ${p.akun}`, true);
    rawData.push({ range: `'${sheetName}'!${columnNumberToLetter(colDesk)}${rn}`, values: [[p.deskripsi]] });
  });
  for (let i = 0; i < userData.length; i += 400) await sheets.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: "USER_ENTERED", data: userData.slice(i, i + 400) } });
  for (let i = 0; i < rawData.length; i += 400) await sheets.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: "RAW", data: rawData.slice(i, i + 400) } });
  console.log(`Selesai menulis ${sorted.length} baris baru.`);
})().catch((e) => { console.error("FATAL ERROR:", e); process.exit(1); });
