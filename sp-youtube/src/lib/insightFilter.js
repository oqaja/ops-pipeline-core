/**
 * Filter manual untuk SP YouTube - Post Insights (input "Run workflow").
 *
 *   INSIGHT_JENIS  : "semua" (default) | "pendek" (Shorts) | "panjang" (Landscape)
 *   INSIGHT_DARI   : tanggal/bulan awal  (tanggal TAYANG video, WIB)
 *   INSIGHT_SAMPAI : tanggal/bulan akhir (boleh kosong = sampai hari ini)
 *
 * Format tanggal yang diterima:
 *   2026-11-05 | 05/11/2026 | 05-11-2026   -> satu hari
 *   2026-11    | 11/2026    | 11-2026      -> satu bulan penuh
 * "Dari" bulan = mulai tgl 1, "Sampai" bulan = sampai akhir bulan.
 * Kalau DARI diisi bulan dan SAMPAI kosong -> cuma bulan itu.
 */

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

function wibMidnightUtcMs(y, m, d) {
  return Date.UTC(y, m - 1, d) - WIB_OFFSET_MS;
}

function validYmd(y, m, d) {
  if (m < 1 || m > 12 || d < 1) return false;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= last;
}

/** Return { kind: "day"|"month", y, m, d? } atau lempar error kalau formatnya salah. */
function parseTanggalInput(raw, label) {
  const s = String(raw || "").trim();
  if (!s) return null;
  let mt;
  if ((mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    const [y, m, d] = [+mt[1], +mt[2], +mt[3]];
    if (validYmd(y, m, d)) return { kind: "day", y, m, d };
  } else if ((mt = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/))) {
    const [d, m, y] = [+mt[1], +mt[2], +mt[3]];
    if (validYmd(y, m, d)) return { kind: "day", y, m, d };
  } else if ((mt = s.match(/^(\d{4})-(\d{1,2})$/))) {
    const [y, m] = [+mt[1], +mt[2]];
    if (m >= 1 && m <= 12) return { kind: "month", y, m };
  } else if ((mt = s.match(/^(\d{1,2})[\/\-](\d{4})$/))) {
    const [m, y] = [+mt[1], +mt[2]];
    if (m >= 1 && m <= 12) return { kind: "month", y, m };
  }
  throw new Error(
    `Format "${label}" nggak dikenali: "${s}". Pakai 2026-11-05 / 05/11/2026 (tanggal) atau 2026-11 / 11/2026 (bulan).`
  );
}

function startMs(p) {
  return p.kind === "day" ? wibMidnightUtcMs(p.y, p.m, p.d) : wibMidnightUtcMs(p.y, p.m, 1);
}

/** Batas akhir EKSKLUSIF (awal hari/bulan berikutnya). */
function endExclusiveMs(p) {
  if (p.kind === "day") return wibMidnightUtcMs(p.y, p.m, p.d) + 24 * 60 * 60 * 1000;
  return p.m === 12 ? wibMidnightUtcMs(p.y + 1, 1, 1) : wibMidnightUtcMs(p.y, p.m + 1, 1);
}

function fmtWib(ms) {
  const d = new Date(ms + WIB_OFFSET_MS);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

function normalizeJenis(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s === "semua") return "semua";
  if (["pendek", "shorts", "short", "video pendek"].includes(s)) return "pendek";
  if (["panjang", "landscape", "long", "video panjang"].includes(s)) return "panjang";
  throw new Error(`Jenis konten nggak dikenali: "${raw}". Pilih semua / pendek / panjang.`);
}

/**
 * Baca filter dari env. Return null kalau nggak ada filter sama sekali
 * (run otomatis -> perilaku lama: 50 video terbaru, semua jenis).
 */
function readInsightFilter(env = process.env, nowMs = Date.now()) {
  const jenis = normalizeJenis(env.INSIGHT_JENIS);
  const dari = parseTanggalInput(env.INSIGHT_DARI, "Dari");
  const sampai = parseTanggalInput(env.INSIGHT_SAMPAI, "Sampai");

  if (!dari && sampai) throw new Error('"Sampai" diisi tapi "Dari" kosong. Isi "Dari" juga.');
  if (jenis === "semua" && !dari) return null;

  let fromMs = null;
  let toMsExcl = null;
  if (dari) {
    fromMs = startMs(dari);
    if (sampai) toMsExcl = endExclusiveMs(sampai);
    else if (dari.kind === "month") toMsExcl = endExclusiveMs(dari);
    else toMsExcl = nowMs + 1; // sampai sekarang
    if (toMsExcl <= fromMs) throw new Error(`Rentang tanggal kebalik: "Sampai" lebih awal dari "Dari".`);
  }

  return { jenis, fromMs, toMsExcl };
}

function describeFilter(f) {
  if (!f) return "tanpa filter (50 video terbaru, semua jenis)";
  const jenisTxt = { semua: "semua jenis", pendek: "video pendek (Shorts)", panjang: "video panjang (Landscape)" }[f.jenis];
  const rentang = f.fromMs !== null ? `tayang ${fmtWib(f.fromMs)} s/d ${fmtWib(f.toMsExcl - 1)}` : "50 video terbaru";
  return `${jenisTxt}, ${rentang}`;
}

/** Cocok dengan rentang tanggal tayang? (selalu true kalau tanpa rentang) */
function inDateRange(f, publishedMs) {
  if (!f || f.fromMs === null) return true;
  return Number.isFinite(publishedMs) && publishedMs >= f.fromMs && publishedMs < f.toMsExcl;
}

function jenisCocok(f, isShorts) {
  if (!f || f.jenis === "semua") return true;
  return f.jenis === "pendek" ? isShorts : !isShorts;
}

module.exports = { readInsightFilter, describeFilter, inDateRange, jenisCocok, parseTanggalInput, normalizeJenis };
