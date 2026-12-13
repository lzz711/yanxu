const { buildSync } = require("esbuild");
const { spawnSync } = require("node:child_process");
const { mkdirSync } = require("node:fs");
const { join } = require("node:path");
const out = join(__dirname, "../node_modules/.cache/studio-tests.cjs");
mkdirSync(join(__dirname, "../node_modules/.cache"), { recursive: true });
buildSync({
  entryPoints: [join(__dirname, "studio.test.tsx")],
  outfile: out,
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  logLevel: "silent",
});
const result = spawnSync(process.execPath, ["--test", out], {
  stdio: "inherit",
});
process.exit(result.status ?? 1);
