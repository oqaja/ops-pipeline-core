/**
 * rules.js
 * Aturan cek kelengkapan per platform. Fungsi di sini MURNI (nggak manggil API),
 * jadi gampang dites. Yang butuh jaringan (cek audio bitrate IG) dikerjain di run.js.
 *
 * Tanggal/jam di-parse pakai parser milik uploader masing-masing platform, biar
 * hasilnya persis sama dengan yang nanti dipakai pas upload.
 */

const { gabungkanTanggalJam } = require("../../sp-tiktok/src/lib/dateUtils");
const { combineDateAndTime } = require("../../sp-youtube/src/lib/dateUtils");
const { parseFlexibleDate, toMinutesOfDay } = require("../../sp-instagram/src/lib/dateUtils");
const { cocokkanFile, isVideo, isImage, sizeMB, COVER_SUFFIX } = require("./fileMatch");

const STATUS_ACC = "acc";
const PRODUCTION_DONE = "✅";
const MAX_VIDEO_MB = 300;
const IG_MAX_SLIDE = 10;
const IG_MAX_CAPTION = 2200;
const IG_MAX_HASHTAG = 30;
// Jeda dari Acc diklik sampai preflight jalan bisa beberapa menit (antrean GitHub).
// Jadwal yang lewatnya masih di dalam jeda ini belum dianggap "lewat".
const TOLERANSI_LEWAT_MENIT = 10;
// Jaring pengaman: jadwal yang udah lewat tapi belum lebih dari sekian jam tetap lolos (dianggap "telat"),
// uploader langsung ngupload secepatnya. Lebih dari ini = Gagal, biar konten basi nggak keupload tanpa sengaja.
// Bisa diubah lewat env PREFLIGHT_MAKS_TELAT_JAM (0 = matiin, jadwal lewat langsung Gagal kayak dulu).
const MAKS_TELAT_JAM = (() => {
  const n = parseFloat(String(process.env.PREFLIGHT_MAKS_TELAT_JAM ?? "").trim());
  return Number.isFinite(n) && n >= 0 ? n : 24;
})();

const PLATFORM = {
  TT: {
    nama: "TikTok",
    statusCol: "STATUS TT",
    jamCol: "JAM UP TT",
    jenis: ["video pendek", "desain"],
    jadwal: (rowF) => gabungkanTanggalJam(rowF["TANGGAL"], rowF["JAM UP TT"]),
  },
  YT: {
    nama: "YouTube",
    statusCol: "STATUS YT",
    jamCol: "JAM UP YT",
    jenis: ["video pendek"],
    // Video Panjang diupload manual; "Acc" di sini dipakai buat matching upload manual -> jangan disentuh.
    lewatiJenis: ["video panjang"],
    jadwal: (rowF, rowS) => combineDateAndTime(rowS["TANGGAL"], rowS["JAM UP YT"], "Asia/Jakarta"),
  },
  IG: {
    nama: "Instagram",
    statusCol: "STATUS IG",
    jamCol: "JAM UP IG",
    jenis: ["desain", "video pendek"],
    jadwal: (rowF, rowS) => {
      const tgl = parseFlexibleDate(rowS["TANGGAL"]);
      const menit = toMinutesOfDay(rowS["JAM UP IG"]);
      if (!tgl || menit === null) return null;
      return new Date(Date.UTC(tgl.getUTCFullYear(), tgl.getUTCMonth(), tgl.getUTCDate(), 0, menit - 7 * 60));
    },
  },
};

const IG_AKUN = ["SP", "NSP", "FP"];

const teks = (v) => String(v == null ? "" : v).trim();

function formatWib(date) {
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(date)
    .replace(",", "");
}

function hitungHashtag(caption) {
  return (String(caption || "").match(/#[\p{L}\p{N}_]+/gu) || []).length;
}

/**
 * Apakah baris ini perlu dicek untuk platform tsb?
 * @returns {{ cek: boolean, alasan?: string }}
 */
function perluDicek(platform, rowF) {
  const def = PLATFORM[platform];
  if (teks(rowF[def.statusCol]).toLowerCase() !== STATUS_ACC) return { cek: false, alasan: "status bukan Acc" };
  const jenis = teks(rowF["JENIS KONTEN"]).toLowerCase();
  if (def.lewatiJenis && def.lewatiJenis.includes(jenis)) return { cek: false, alasan: `${rowF["JENIS KONTEN"]} diupload manual` };
  if (jenis && !def.jenis.includes(jenis)) {
    return { cek: false, alasan: `jenis '${rowF["JENIS KONTEN"]}' nggak diupload otomatis di ${def.nama}` };
  }
  return { cek: true };
}

function cekSheet(platform, rowF, rowS, now, paksa) {
  const def = PLATFORM[platform];
  const masalah = [];

  if (!teks(rowF["JUDUL KONTEN"])) masalah.push("JUDUL KONTEN kosong");
  if (!teks(rowF["JENIS KONTEN"])) masalah.push("JENIS KONTEN kosong");
  if (teks(rowF["PRODUCTION"]) !== PRODUCTION_DONE) masalah.push("PRODUCTION belum ✅");

  if (platform === "IG") {
    const akun = teks(rowF["AKUN"]).toUpperCase();
    if (!IG_AKUN.includes(akun)) masalah.push(akun ? `AKUN '${rowF["AKUN"]}' nggak punya automation IG` : "AKUN kosong");
  }

  const jadwal = def.jadwal(rowF, rowS);
  if (!jadwal || isNaN(jadwal.getTime())) {
    masalah.push(`TANGGAL / ${def.jamCol} kosong atau formatnya salah (contoh jam: 19.15)`);
  } else if (!paksa && jadwal.getTime() < now.getTime() - TOLERANSI_LEWAT_MENIT * 60 * 1000) {
    const telatJam = (now.getTime() - jadwal.getTime()) / 3600000;
    if (telatJam > MAKS_TELAT_JAM) {
      masalah.push(MAKS_TELAT_JAM > 0
        ? `jadwal udah lewat lebih dari ${MAKS_TELAT_JAM} jam (${formatWib(jadwal)} WIB) - ganti TANGGAL/JAM UP atau klik "Upload sekarang"`
        : `jadwal udah lewat (${formatWib(jadwal)} WIB)`);
    } else {
      return { masalah, jadwal, telat: true };
    }
  }

  return { masalah, jadwal };
}

/**
 * @returns {{ masalah: string[], igPerluValidasi: object[] }}
 *   igPerluValidasi = file IG yang masih perlu dicek lewat jaringan (audio bitrate, ukuran foto)
 */
function cekFile(platform, rowF, files) {
  const judul = teks(rowF["JUDUL KONTEN"]);
  const jenis = teks(rowF["JENIS KONTEN"]).toLowerCase();
  const masalah = [];
  const igPerluValidasi = [];
  if (!judul) return { masalah, igPerluValidasi };

  const m = cocokkanFile(files, judul);
  const namaList = (arr) => arr.map((f) => `'${f.name}'`).join(", ");

  if (jenis === "video pendek") {
    if (m.exact.length === 0) {
      masalah.push(`file video '${judul}' belum ada di SIAP UPLOAD`);
    } else if (m.exact.length > 1) {
      masalah.push(`ada ${m.exact.length} file bernama sama (${namaList(m.exact)}), sisain satu`);
    } else {
      const f = m.exact[0];
      if (!isVideo(f)) masalah.push(`'${f.name}' bukan file video`);
      else if (sizeMB(f) === 0) masalah.push(`'${f.name}' ukurannya 0 MB (upload ke Drive belum kelar?)`);
      else if (sizeMB(f) > MAX_VIDEO_MB) masalah.push(`'${f.name}' ${sizeMB(f).toFixed(0)} MB, kegedean (maks ${MAX_VIDEO_MB} MB)`);
      else if (platform === "IG") igPerluValidasi.push(f);
    }

    if (platform === "IG") {
      if (m.numbered.length >= 2) {
        masalah.push(`ada file bernomor (${namaList(m.numbered.map((n) => n.file))}), IG bakal posting carousel, bukan video`);
      }
      if (teks(rowF["COVER/THUMB"]) === PRODUCTION_DONE) {
        if (m.cover.length === 0) masalah.push(`cover '${judul} ${COVER_SUFFIX}' belum ada (COVER/THUMB dicentang)`);
        else if (m.cover.length > 1) masalah.push(`ada ${m.cover.length} file cover (${namaList(m.cover)}), sisain satu`);
        else if (!isImage(m.cover[0])) masalah.push(`cover '${m.cover[0].name}' bukan gambar`);
        else igPerluValidasi.push(m.cover[0]);
      }
    }
  }

  if (jenis === "desain") {
    const slides = m.numbered;
    const pakaiSlide = platform === "TT" || slides.length >= 2 || (slides.length === 1 && m.exact.length === 0);

    if (pakaiSlide) {
      if (slides.length === 0) {
        if (m.exact.length > 0 && platform === "TT") {
          masalah.push(`TikTok butuh nama file bernomor ('${judul} 1.png' dst), '${m.exact[0].name}' nggak kebaca`);
        } else {
          masalah.push(`slide '${judul} 1', '${judul} 2', dst belum ada di SIAP UPLOAD`);
        }
      } else {
        const nomor = slides.map((s) => s.number);
        const dobel = nomor.filter((n, i) => nomor.indexOf(n) !== i);
        if (dobel.length) masalah.push(`slide nomor ${[...new Set(dobel)].join(", ")} dobel`);
        const unik = [...new Set(nomor)];
        const max = Math.max(...unik);
        const bolong = [];
        for (let n = 1; n <= max; n++) if (!unik.includes(n)) bolong.push(n);
        if (bolong.length) masalah.push(`slide nomor ${bolong.join(", ")} nggak ada (yang ada: ${unik.join(", ")})`);
        const bukanGambar = slides.filter((s) => !isImage(s.file));
        if (bukanGambar.length) masalah.push(`bukan gambar: ${namaList(bukanGambar.map((s) => s.file))}`);
        if (platform === "IG" && slides.length > IG_MAX_SLIDE) masalah.push(`IG maksimal ${IG_MAX_SLIDE} slide, ada ${slides.length}`);
        if (platform === "IG" && !bukanGambar.length) igPerluValidasi.push(...slides.map((s) => s.file));
      }
    } else {
      // IG, foto tunggal tanpa nomor
      if (m.exact.length === 0) masalah.push(`foto '${judul}' belum ada di SIAP UPLOAD`);
      else if (m.exact.length > 1) masalah.push(`ada ${m.exact.length} file bernama sama (${namaList(m.exact)}), sisain satu`);
      else if (!isImage(m.exact[0])) masalah.push(`'${m.exact[0].name}' bukan gambar`);
      else igPerluValidasi.push(m.exact[0]);
    }
  }

  return { masalah, igPerluValidasi };
}

/**
 * @param {{ blok: {captionHashtag:string}|null, captionIG: string|null }} docs
 *   blok      = hasil parser per-blok (docsReader TikTok/YouTube) -> sumber kebenaran "caption ada / nggak"
 *   captionIG = teks yang bakal dipakai uploader IG (buat cek panjang & hashtag)
 */
function cekDocs(platform, rowF, docs) {
  const judul = teks(rowF["JUDUL KONTEN"]);
  const masalah = [];
  if (!judul || platform === "YT") return { masalah }; // YT: deskripsi boleh kosong

  if (!docs.blok) {
    masalah.push(`blok 'Judul Konten: ${judul}' nggak ketemu di BRIEF 2026`);
    return { masalah };
  }
  if (!teks(docs.blok.captionHashtag)) {
    masalah.push("'Caption + Hashtag' di BRIEF 2026 masih kosong");
    return { masalah };
  }

  if (platform === "IG") {
    const cap = docs.captionIG;
    if (!teks(cap)) {
      masalah.push("caption ada di BRIEF 2026, tapi pembaca IG nggak nemu (cek label 'Caption + Hashtag:')");
    } else {
      if (cap.length > IG_MAX_CAPTION) masalah.push(`caption ${cap.length} karakter, IG maksimal ${IG_MAX_CAPTION}`);
      const tag = hitungHashtag(cap);
      if (tag > IG_MAX_HASHTAG) masalah.push(`hashtag ada ${tag}, IG maksimal ${IG_MAX_HASHTAG}`);
    }
  }

  return { masalah };
}

module.exports = {
  PLATFORM,
  IG_AKUN,
  TOLERANSI_LEWAT_MENIT,
  MAKS_TELAT_JAM,
  perluDicek,
  cekSheet,
  cekFile,
  cekDocs,
  formatWib,
  hitungHashtag,
};
