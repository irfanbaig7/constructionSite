import { copyFile, cp, mkdir } from "node:fs/promises";

const bundleDirectory = ".open-next/pages/_worker.js";

await cp(".open-next/assets", ".open-next/pages", { recursive: true });
await mkdir(bundleDirectory, { recursive: true });
await copyFile(".open-next/pages-worker/worker.js", `${bundleDirectory}/worker.js`);
await copyFile("scripts/pages-worker.mjs", `${bundleDirectory}/index.js`);
