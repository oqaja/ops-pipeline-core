/**
 * fileMatch.js
 * Cocokin file di SIAP UPLOAD ke JUDUL KONTEN dengan aturan yang SAMA dengan uploader:
 *  - nama dinormalisasi pakai normalizeTitleForMatch (titleMatch.js, identik di semua folder)
 *  - ekstensi dibuang dulu
 *  - "Judul"            -> file utama (video / foto tunggal)
 *  - "Judul 1", "Judul-2", "Judul_3" -> slide carousel (pola driveFinder IG, sekarang dipakai TT juga)
 *  - "Judul Cover"      -> cover (cuma dipakai IG)
 */

const { normalizeTitleForMatch } = require("../../sp-instagram/src/lib/titleMatch");

const COVER_SUFFIX = "Cover";

function stripExtension(fileName) {
  const lastDot = fileName.lastIndexOf(".");
  if (lastDot === -1) return fileName;
  return fileName.substring(0, lastDot);
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * @param {Array<{id,name,mimeType,size}>} files isi folder SIAP UPLOAD
 * @param {string} judul JUDUL KONTEN
 * @returns {{ exact: object[], numbered: {number:number,file:object}[], cover: object[] }}
 */
function cocokkanFile(files, judul) {
  const target = normalizeTitleForMatch(judul);
  const hasil = { exact: [], numbered: [], cover: [] };
  if (!target) return hasil;

  const coverName = normalizeTitleForMatch(`${target} ${COVER_SUFFIX}`);
  const numberedPattern = new RegExp(`^${escapeRegex(target)}[\\s\\-_]+(\\d+)$`, "i");

  for (const file of files) {
    const nama = normalizeTitleForMatch(stripExtension(file.name || ""));
    if (nama === target) {
      hasil.exact.push(file);
      continue;
    }
    if (nama === coverName) {
      hasil.cover.push(file);
      continue;
    }
    const m = nama.match(numberedPattern);
    if (m) hasil.numbered.push({ number: parseInt(m[1], 10), file });
  }

  hasil.numbered.sort((a, b) => a.number - b.number);
  return hasil;
}

const isVideo = (f) => String(f.mimeType || "").indexOf("video/") === 0;
const isImage = (f) => String(f.mimeType || "").indexOf("image/") === 0;
const sizeMB = (f) => (f.size ? parseInt(f.size, 10) : 0) / (1024 * 1024);

module.exports = { cocokkanFile, stripExtension, isVideo, isImage, sizeMB, COVER_SUFFIX };
