/* eslint-disable @typescript-eslint/no-var-requires */
// Compiles src/ into build/ with esbuild and keeps doing it as files change: each .ts file on
// its own, the same layout `tsc --build` gives, in well under a second instead of minutes.
// esbuild does not check types: run `npx tsc --noEmit -p tsconfig.json` (or the tests) for that.
// Used by docker-compose.dev.yml, where nodemon restarts the server when build/ changes.

const esbuild = require("esbuild");
const fs = require("fs");
const path = require("path");

const SRC = "src";
/** How often to look for files that were added or removed. */
const SCAN_MS = 2000;

const listSources = dir =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return listSources(file);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".spec.ts") && !entry.name.endsWith(".d.ts") ? [file] : [];
  });

let context = null;
let sources = "";

const start = async () => {
  const files = listSources(SRC);
  const key = files.join("\n");
  if (key === sources) return;
  sources = key;
  if (context) await context.dispose();
  context = await esbuild.context({
    entryPoints: files,
    outdir: "build",
    outbase: SRC,
    platform: "node",
    format: "cjs",
    target: "node22",
    sourcemap: true,
    tsconfig: "tsconfig.json",
    logLevel: "info",
  });
  // esbuild watches by polling, which also sees changes made on the host of a bind mount.
  await context.watch();
};

start().catch(error => {
  console.error(error);
  process.exit(1);
});
setInterval(() => start().catch(error => console.error(error)), SCAN_MS);
