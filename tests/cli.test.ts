import { spawnSync } from "node:child_process";
import { mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("database command entry points", () => {
  it.each([
    { script: "seed", message: "Seed failed; its transaction was rolled back." },
    { script: "migrate", message: "Migration failed." },
  ])("$script reaches configuration validation in a real Node process", ({ script, message }) => {
    const directory = mkdtempSync(join(tmpdir(), "placement-cli-"));
    try {
      // An empty working directory prevents any real .env file from being read.
      const result = spawnSync(process.execPath, [
        resolve("node_modules/tsx/dist/cli.mjs"),
        resolve(`scripts/${script}.ts`),
      ], {
        cwd: directory,
        env: { ...process.env, DATABASE_URL: "", MIGRATION_DATABASE_URL: "" },
        encoding: "utf8",
        timeout: 20_000,
      });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(message);
      expect(result.stderr).toContain("DATABASE_URL");
      expect(result.stderr).not.toContain("SyntaxError");
    } finally {
      rmdirSync(directory);
    }
  });
});
