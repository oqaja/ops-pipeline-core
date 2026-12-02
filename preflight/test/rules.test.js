const test = require("node:test");
const assert = require("node:assert");
const rules = require("../src/rules");
const { gabungCatatanPlatform } = require("../src/catatan");
const { cocokkanFile } = require("../src/fileMatch");

const NOW = new Date("2026-11-29T03:00:00Z"); // 29 Nov 10.00 WIB
const MB = 1024 * 1024;
const vid = (name, mb = 50) => ({ id: name, name, mimeType: "video/mp4", size: String(mb * MB) });
const img = (name, mb = 1) => ({ id: name, name, mimeType: "image/png", size: String(mb * MB) });

function baris(extra = {}) {
  const rowF = {
    "JUDUL KONTEN": "Lug outsole trail",
    "JENIS KONTEN": "Video Pendek",
    PRODUCTION: "✅",
    AKUN: "SP",
    TANGGAL: "30-Nov-2026",
    "JAM UP TT": "19.15",
    "JAM UP YT": "19.15",
    "JAM UP IG": "19.15",
    "STATUS TT": "Acc",
    "STATUS YT": "Acc",
    "STATUS IG": "Acc",
    "COVER/THUMB": "",
    CATATAN: "",
    ...extra,
  };
  // serial: 30 Nov 2026 = 46356, 19.15 = 0.80208
  const rowS = { ...rowF, TANGGAL: 46356, "JAM UP YT": 0.8020833, "JAM UP IG": 0.8020833, ...(extra._serial || {}) };
  return { rowF, rowS };
}

test("catatan: ganti baris platform sendiri, baris lain aman", () => {
  const lama = "[28/11/2026 11:08] Status diubah ke \"Uploaded\"\nIG: Sukses\nTT: Gagal lama";
  assert.strictEqual(
    gabungCatatanPlatform(lama, "TT", "Ready"),
    "[28/11/2026 11:08] Status diubah ke \"Uploaded\"\nIG: Sukses\nTT: Ready"
  );
  assert.strictEqual(gabungCatatanPlatform("", "YT", "x"), "YT: x");
});

test("fileMatch: pola nomor sama kayak IG (spasi, -, _)", () => {
  const m = cocokkanFile([img("Judul 1.png"), img("Judul-2.png"), img("judul_3.PNG"), img("Judul cover.png"), vid("Judul.mp4"), img("Judul final.png")], "Judul");
  assert.deepStrictEqual(m.numbered.map((n) => n.number), [1, 2, 3]);
  assert.strictEqual(m.exact.length, 1);
  assert.strictEqual(m.cover.length, 1);
});

test("perluDicek: Video Panjang YT dilewati, status bukan Acc dilewati", () => {
  const { rowF } = baris({ "JENIS KONTEN": "Video Panjang" });
  assert.strictEqual(rules.perluDicek("YT", rowF).cek, false);
  assert.strictEqual(rules.perluDicek("TT", baris({ "STATUS TT": "Scheduled" }).rowF).cek, false);
  assert.strictEqual(rules.perluDicek("TT", baris().rowF).cek, true);
});

test("cekSheet: semua platform lolos kalau data lengkap & jadwal ke depan", () => {
  const { rowF, rowS } = baris();
  for (const p of ["TT", "YT", "IG"]) {
    const r = rules.cekSheet(p, rowF, rowS, NOW, false);
    assert.deepStrictEqual(r.masalah, [], p);
    assert.strictEqual(r.jadwal.toISOString(), "2026-11-30T12:15:00.000Z", p);
  }
});

test("cekSheet: PRODUCTION, jam kosong, jadwal lewat", () => {
  const { rowF, rowS } = baris({ PRODUCTION: "", "JAM UP TT": "" });
  const r = rules.cekSheet("TT", rowF, rowS, NOW, false);
  assert.ok(r.masalah.some((m) => m.includes("PRODUCTION")));
  assert.ok(r.masalah.some((m) => m.includes("JAM UP TT")));

  const lewat = baris({ TANGGAL: "27-Nov-2026", _serial: { TANGGAL: 46353 } }); // telat ±39 jam
  for (const p of ["TT", "YT", "IG"]) assert.ok(rules.cekSheet(p, lewat.rowF, lewat.rowS, NOW, false).masalah.some((m) => m.includes("lebih dari 24 jam")), p);
  assert.deepStrictEqual(rules.cekSheet("IG", lewat.rowF, lewat.rowS, NOW, true).masalah, [], "upload sekarang = cek jam di-skip");
});

test("cekSheet: telat masih di bawah 24 jam tetap lolos (jaring pengaman)", () => {
  const telat = baris({ TANGGAL: "28-Nov-2026", _serial: { TANGGAL: 46354 } }); // 28 Nov 19.15, sekarang 29 Nov 10.00
  for (const p of ["TT", "YT", "IG"]) {
    const r = rules.cekSheet(p, telat.rowF, telat.rowS, NOW, false);
    assert.deepStrictEqual(r.masalah, [], p);
    assert.strictEqual(r.telat, true, p);
  }
  assert.strictEqual(rules.MAKS_TELAT_JAM, 24);
});

test("cekSheet: masih dalam toleransi 10 menit belum dianggap lewat", () => {
  const { rowF, rowS } = baris({ TANGGAL: "29-Nov-2026", "JAM UP TT": "09.55", _serial: { TANGGAL: 46355 } });
  assert.deepStrictEqual(rules.cekSheet("TT", rowF, rowS, NOW, false).masalah, []);
});

test("cekFile video: belum ada, dobel, kegedean, IG ketipu file bernomor", () => {
  const { rowF } = baris();
  assert.ok(rules.cekFile("TT", rowF, []).masalah[0].includes("belum ada"));
  assert.ok(rules.cekFile("TT", rowF, [vid("Lug outsole trail.mp4"), img("Lug outsole trail.png")]).masalah[0].includes("bernama sama"));
  assert.ok(rules.cekFile("YT", rowF, [vid("Lug outsole trail.mp4", 301)]).masalah[0].includes("kegedean"));
  assert.deepStrictEqual(rules.cekFile("TT", rowF, [vid("Lug outsole trail.mp4", 299)]).masalah, []);
  const ig = rules.cekFile("IG", rowF, [vid("Lug outsole trail.mp4"), img("Lug outsole trail 1.png"), img("Lug outsole trail 2.png")]);
  assert.ok(ig.masalah.some((m) => m.includes("carousel")));
});

test("cekFile IG: cover wajib kalau COVER/THUMB dicentang", () => {
  const { rowF } = baris({ "COVER/THUMB": "✅" });
  assert.ok(rules.cekFile("IG", rowF, [vid("Lug outsole trail.mp4")]).masalah[0].includes("cover"));
  assert.deepStrictEqual(rules.cekFile("IG", rowF, [vid("Lug outsole trail.mp4"), img("Lug outsole trail Cover.png")]).masalah, []);
  assert.deepStrictEqual(rules.cekFile("TT", rowF, [vid("Lug outsole trail.mp4")]).masalah, [], "TT nggak pakai cover");
});

test("cekFile carousel: bolong, dobel, lebih dari 10 di IG, TT butuh nomor", () => {
  const { rowF } = baris({ "JENIS KONTEN": "Desain" });
  const bolong = rules.cekFile("TT", rowF, [img("Lug outsole trail 1.png"), img("Lug outsole trail 2.png"), img("Lug outsole trail 4.png")]);
  assert.ok(bolong.masalah[0].includes("nomor 3"));
  const dobel = rules.cekFile("IG", rowF, [img("Lug outsole trail 1.png"), img("Lug outsole trail 1.jpg"), img("Lug outsole trail 2.png")]);
  assert.ok(dobel.masalah[0].includes("dobel"));
  const banyak = Array.from({ length: 11 }, (_, i) => img(`Lug outsole trail ${i + 1}.png`));
  assert.ok(rules.cekFile("IG", rowF, banyak).masalah.some((m) => m.includes("maksimal 10")));
  assert.deepStrictEqual(rules.cekFile("TT", rowF, banyak).masalah, []);
  assert.ok(rules.cekFile("TT", rowF, [img("Lug outsole trail.png")]).masalah[0].includes("bernomor"));
  assert.deepStrictEqual(rules.cekFile("IG", rowF, [img("Lug outsole trail.png")]).masalah, [], "IG boleh foto tunggal");
});

test("cekDocs: blok hilang, caption kosong, YT bebas, batas IG", () => {
  const { rowF } = baris();
  assert.ok(rules.cekDocs("TT", rowF, { blok: null }).masalah[0].includes("nggak ketemu"));
  assert.ok(rules.cekDocs("IG", rowF, { blok: { captionHashtag: "" }, captionIG: "caption konten lain" }).masalah[0].includes("kosong"));
  assert.deepStrictEqual(rules.cekDocs("YT", rowF, { blok: null }).masalah, []);
  const tags = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(" ");
  assert.ok(rules.cekDocs("IG", rowF, { blok: { captionHashtag: tags }, captionIG: tags }).masalah[0].includes("hashtag"));
  assert.ok(rules.cekDocs("IG", rowF, { blok: { captionHashtag: "a" }, captionIG: "a".repeat(2201) }).masalah[0].includes("2200"));
  assert.deepStrictEqual(rules.cekDocs("TT", rowF, { blok: { captionHashtag: "ok #sepatu" } }).masalah, []);
});
