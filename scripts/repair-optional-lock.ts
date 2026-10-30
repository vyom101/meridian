import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

// npm on Windows can omit the top-level @emnapi peer nodes used by Linux/WASM
// packages even after a lock-only install. Preserve the tested graph and fill
// only these pinned optional nodes from their official registry metadata.
async function main() {
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
  lock.packages[""].optionalDependencies = { ...manifest.optionalDependencies };
  lock.packages[""].engines = { ...manifest.engines };
  for (const name of ["@emnapi/core", "@emnapi/runtime", "@emnapi/wasi-threads"]) {
    const version = z.string().regex(/^\d+\.\d+\.\d+$/).parse(manifest.optionalDependencies?.[name]);
    const response = await fetch(`https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`, { redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error("Official optional package metadata unavailable.");
    const metadata = z.object({ name: z.literal(name), version: z.literal(version), license: z.string(), dependencies: z.record(z.string(), z.string()), dist: z.object({ tarball: z.url(), integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]+=*$/) }) }).parse(await response.json());
    if (new URL(metadata.dist.tarball).hostname !== "registry.npmjs.org") throw new Error("Unexpected package source.");
    lock.packages[`node_modules/${name}`] = { version, resolved: metadata.dist.tarball, integrity: metadata.dist.integrity, license: metadata.license, optional: true, dependencies: metadata.dependencies };
  }
  lock.packages = Object.fromEntries(Object.entries(lock.packages).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  writeFileSync("package-lock.json", JSON.stringify(lock, null, 2) + "\n");
  console.log("Repaired the pinned optional package records using official integrity metadata.");
}
main().catch(() => { console.error("Optional lock repair failed; no package scripts were executed."); process.exitCode = 1; });
