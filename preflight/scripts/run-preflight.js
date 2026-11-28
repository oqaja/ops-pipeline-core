const { runPreflight } = require("../src/run");

runPreflight().catch((err) => {
  console.error(`Preflight GAGAL jalan (status di sheet nggak diubah): ${err.stack || err.message}`);
  process.exit(1);
});
