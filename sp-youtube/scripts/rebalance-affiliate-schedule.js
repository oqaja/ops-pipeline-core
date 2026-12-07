// Rapikan jadwal tab affiliate jadi maksimal N video per hari per akun (default 7).
// Cuma sentuh baris yang BELUM diupload (status akun Belum/kosong, VIDEO ID kosong).
// Baris yang geser ke hari berikutnya; hari baru dibuat di akhir kalau perlu.
// Env: PER_DAY (default 7), DRY_RUN (default true), MIN_LEAD_MIN (default 45).
(async () => {
  const perDay = parseInt(process.env.PER_DAY || "7", 10);
  const dryRun = String(process.env.DRY_RUN || "true").toLowerCase() !== "false";
  const minLead = parseInt(process.env.MIN_LEAD_MIN || "45", 10) * 60 * 1000;
  console.log(`Rebalance jadwal affiliate - per hari ${perDay} - dryRun=${dryRun}`);

  const { CONFIG } = require("../src/lib/config");
  const { getGoogleAuthClients } = require("../src/lib/googleAuth");
  const { readSheetAsObjects, getHeaderColumnMap, columnNumberToLetter } = require("../src/lib/sheetsHelper");
  const { combineDateAndTime } = require("../src/lib/dateUtils");

  const spreadsheetId = process.env.AFFILIATE_SPREADSHEET_ID || CONFIG.KALENDER_SPREADSHEET_ID;
  const sheetName = process.env.AFFILIATE_SHEET_NAME || "UPLOAD AFFILIATE NOV";
  const { sheets } = await getGoogleAuthClients();
  const { rows } = await readSheetAsObjects(sheets, spreadsheetId, sheetName);
  const headerMap = await getHeaderColumnMap(sheets, spreadsheetId, sheetName);
  const colTanggal = headerMap["TANGGAL"], colJam = headerMap["JAM (WIB)"];
  if (!colTanggal || !colJam) throw new Error("Kolom TANGGAL / JAM (WIB) tidak ketemu.");

  const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const WIB = 7 * 3600 * 1000;
  const wib = (ms) => new Date(ms + WIB);
  const dayKey = (ms) => wib(ms).toISOString().slice(0, 10);
  const timeStr = (ms) => { const d = wib(ms); return `${String(d.getUTCHours()).padStart(2, "0")}.${String(d.getUTCMinutes()).padStart(2, "0")}`; };
  const tanggalStr = (key) => { const [y, m, d] = key.split("-").map(Number); return `${d}-${BULAN[m - 1]}-${y}`; };
  const instant = (key, hhmm) => { const [y, m, d] = key.split("-").map(Number); const [hh, mm] = hhmm.split(".").map(Number); return Date.UTC(y, m - 1, d, hh, mm) - WIB; };
  const addDay = (key) => dayKey(instant(key, "12.00") + 24 * 3600 * 1000);

  const now = Date.now();
  const updates = []; // {rowNumber, key, hhmm}
  for (const akun of ["SP", "DFM", "FAP", "MT"]) {
    const own = rows.filter((r) => String(r[`STATUS ${akun}`] || "").trim() !== "Skip" && String(r["JUDUL"] || "").trim());
    const info = own.map((r) => {
      const d = combineDateAndTime(r["TANGGAL"], r["JAM (WIB)"], CONFIG.TIMEZONE);
      const st = String(r[`STATUS ${akun}`] || "").trim();
      const vid = String(r[`VIDEO ID ${akun}`] || "").trim();
      return { r, no: parseInt(String(r["NO"]), 10), ms: d ? d.getTime() : null, pending: !vid && (st === "Belum" || st === "") };
    });
    if (info.some((x) => x.ms === null)) console.log(`  [${akun}] ADA baris dengan TANGGAL/JAM tidak valid - dilewati.`);
    const valid = info.filter((x) => x.ms !== null);
    const upByDay = {}; const slotsByDay = {};
    for (const x of valid) {
      const k = dayKey(x.ms);
      if (!x.pending) upByDay[k] = (upByDay[k] || 0) + 1;
      else (slotsByDay[k] = slotsByDay[k] || []).push(timeStr(x.ms));
    }
    const queue = valid.filter((x) => x.pending).sort((a, b) => a.no - b.no);
    if (queue.length === 0) { console.log(`[${akun}] tidak ada baris pending.`); continue; }
    const days = [...new Set([...Object.keys(upByDay), ...Object.keys(slotsByDay)])].sort();
    let patternDay = null;
    for (const k of days) if ((slotsByDay[k] || []).length >= perDay) patternDay = slotsByDay[k].slice().sort();
    if (!patternDay) patternDay = Object.values(slotsByDay).sort((a, b) => b.length - a.length)[0].slice().sort();
    const perDayAssign = {};
    let qi = 0;
    const place = (k, slots) => {
      const cap = Math.max(0, perDay - (upByDay[k] || 0));
      const use = slots.slice().sort().filter((t) => instant(k, t) >= now + minLead).slice(0, cap);
      for (const t of use) { if (qi >= queue.length) break; const x = queue[qi++]; (perDayAssign[k] = perDayAssign[k] || []).push(t); updates.push({ akun, rowNumber: x.r._rowNumber, no: x.no, key: k, hhmm: t, oldMs: x.ms }); }
    };
    for (const k of days) place(k, slotsByDay[k] || []);
    let k = days[days.length - 1];
    let guard = 0;
    while (qi < queue.length && guard++ < 60) { k = addDay(k); place(k, patternDay.slice(0, perDay)); }
    if (qi < queue.length) console.log(`  [${akun}] MASIH ADA ${queue.length - qi} baris tidak kebagian slot!`);
    const lastKey = Object.keys(perDayAssign).sort().pop();
    console.log(`[${akun}] pending=${queue.length} | hari terakhir=${lastKey} | per hari: ` + Object.keys(perDayAssign).sort().map((d) => `${d.slice(5)}:${perDayAssign[d].length}`).join(" "));
  }

  const changed = updates.filter((u) => `${u.key} ${u.hhmm}` !== `${dayKey(u.oldMs)} ${timeStr(u.oldMs)}`);
  console.log(`Total baris pending diproses: ${updates.length}, yang berubah jadwalnya: ${changed.length}`);
  for (const u of changed.slice(0, 12)) console.log(`  contoh NO ${u.no} [${u.akun}]: ${dayKey(u.oldMs)} ${timeStr(u.oldMs)} -> ${u.key} ${u.hhmm}`);
  if (dryRun) { console.log("DRY RUN - tidak ada yang ditulis."); return; }

  const tL = columnNumberToLetter(colTanggal), jL = columnNumberToLetter(colJam);
  const dataDate = [], dataTime = [];
  for (const u of changed) {
    dataDate.push({ range: `'${sheetName}'!${tL}${u.rowNumber}`, values: [[tanggalStr(u.key)]] });
    dataTime.push({ range: `'${sheetName}'!${jL}${u.rowNumber}`, values: [[u.hhmm]] });
  }
  for (let i = 0; i < dataDate.length; i += 200) {
    await sheets.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: "USER_ENTERED", data: dataDate.slice(i, i + 200) } });
    await sheets.spreadsheets.values.batchUpdate({ spreadsheetId, requestBody: { valueInputOption: "RAW", data: dataTime.slice(i, i + 200) } });
  }
  console.log(`Selesai menulis ${changed.length} baris.`);
})().catch((e) => { console.error("FATAL ERROR:", e); process.exit(1); });
