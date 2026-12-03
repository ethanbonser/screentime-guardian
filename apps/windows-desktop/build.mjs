// Bundles the Electron main + preload processes. The renderer (src/renderer) is owned by the UI agent.
import { build } from "esbuild";

const common = {
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  external: ["electron"],
  sourcemap: true,
};

await build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "dist/main.cjs" });
await build({ ...common, entryPoints: ["src/main/preload.ts"], outfile: "dist/preload.cjs" });
console.log("windows-desktop built -> dist/");
