// Bundles the MV3 service worker. src/popup and src/overlay are owned by the UI agent.
import { build } from "esbuild";

await build({
  entryPoints: ["src/background/serviceWorker.ts"],
  outfile: "dist/serviceWorker.js",
  bundle: true,
  format: "iife",
  target: "chrome120",
  sourcemap: true,
});
// Popup bundle: lets the UI import shared-core (e.g. recommendScreentime) instead of duplicating rules.
// Point popup.html at ../../dist/popup.js when you switch over.
await build({
  entryPoints: ["src/popup/popup.js"],
  outfile: "dist/popup.js",
  bundle: true,
  format: "iife",
  target: "chrome120",
  sourcemap: true,
});
console.log("web-extension built -> dist/serviceWorker.js, dist/popup.js");
