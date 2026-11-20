import { build } from "esbuild";
import { cp, mkdir } from "node:fs/promises";

await mkdir("www", { recursive: true });
await Promise.all([cp("src/index.html", "www/index.html"), cp("src/styles.css", "www/styles.css")]);
await build({ entryPoints: ["src/main.js"], outfile: "www/main.js", bundle: true, platform: "browser", target: ["chrome90"], minify: true });
