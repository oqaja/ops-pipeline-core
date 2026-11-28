/**
 * catatan.js
 * Tulis CATATAN tanpa nimpa catatan platform lain / catatan manual tim.
 * YouTube cuma punya satu baris sendiri yang diawali "YT:" - baris itu yang diganti,
 * sisanya dibiarkan. Aturannya sama dengan appendToCatatan() di uploader IG.
 */

const { CONFIG } = require("./config");
const { setCellValue, columnNumberToLetter } = require("./sheetsHelper");

const PREFIX = "YT:";

function gabungCatatanYT(existing, message) {
  const lainnya = String(existing || "")
    .split("\n")
    .filter((line) => line.trim() !== "" && line.trim().indexOf(PREFIX) !== 0);
  return [...lainnya, `${PREFIX} ${message}`].join("\n");
}

/** Baca isi CATATAN terbaru lalu ganti baris "YT:". colNumber 1-based (dari getHeaderColumnMap). */
async function tulisCatatanYT(sheets, nomorBaris, colNumber, message) {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: CONFIG.KALENDER_SPREADSHEET_ID,
    range: `'${CONFIG.SHEET_NAME}'!${columnNumberToLetter(colNumber)}${nomorBaris}`,
  });
  const existing = (res.data.values && res.data.values[0] && res.data.values[0][0]) || "";
  await setCellValue(sheets, CONFIG.KALENDER_SPREADSHEET_ID, CONFIG.SHEET_NAME, nomorBaris, colNumber, gabungCatatanYT(existing, message));
}

module.exports = { tulisCatatanYT, gabungCatatanYT };
