/**
 * catatan.js
 * Tulis CATATAN tanpa nimpa catatan platform lain / catatan manual tim.
 * TikTok cuma punya satu baris sendiri yang diawali "TT:" - baris itu yang diganti,
 * sisanya dibiarkan. Aturannya sama dengan appendToCatatan() di uploader IG.
 */

const { CONFIG } = require("./config");
const { updateCell } = require("./sheetRaw");

const PREFIX = "TT:";

function colToLetter(colIndex) {
  let letter = "";
  let n = colIndex + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

function gabungCatatanTT(existing, message) {
  const lainnya = String(existing || "")
    .split("\n")
    .filter((line) => line.trim() !== "" && line.trim().indexOf(PREFIX) !== 0);
  return [...lainnya, `${PREFIX} ${message}`].join("\n");
}

/** Baca isi CATATAN terbaru (bukan dari grid awal run, biar tulisan preflight/IG nggak ketimpa) lalu ganti baris "TT:". */
async function tulisCatatanTT(sheets, nomorBaris, idxCatatan, message) {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: CONFIG.SPREADSHEET_ID,
    range: `'${CONFIG.SHEET_NAME}'!${colToLetter(idxCatatan)}${nomorBaris}`,
  });
  const existing = (res.data.values && res.data.values[0] && res.data.values[0][0]) || "";
  await updateCell(sheets, CONFIG.SPREADSHEET_ID, CONFIG.SHEET_NAME, nomorBaris, idxCatatan, gabungCatatanTT(existing, message));
}

module.exports = { tulisCatatanTT, gabungCatatanTT };
