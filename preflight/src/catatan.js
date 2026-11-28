/**
 * catatan.js
 * Kolom CATATAN dipakai bareng semua platform. Tiap platform cuma punya SATU baris
 * miliknya sendiri, diawali "IG:", "TT:", atau "YT:". Nulis catatan baru = ganti baris
 * platform itu aja, baris lain (platform lain, catatan manual tim) nggak disentuh.
 *
 * Aturan ini sama persis dengan appendToCatatan() di statusUpdater.js folder-folder instagram.
 */

/**
 * @param {string} existing isi CATATAN sekarang
 * @param {string} prefix "IG" | "TT" | "YT"
 * @param {string} message isi catatan baru (tanpa prefix)
 * @returns {string}
 */
function gabungCatatanPlatform(existing, prefix, message) {
  const tag = `${prefix}:`;
  const lainnya = String(existing || "")
    .split("\n")
    .filter((line) => line.trim() !== "" && line.trim().indexOf(tag) !== 0);
  return [...lainnya, `${tag} ${message}`].join("\n");
}

module.exports = { gabungCatatanPlatform };
