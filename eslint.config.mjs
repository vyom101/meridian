import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  globalIgnores([".next/**", "out/**", "tmp/**", "coverage/**", "drizzle/meta/**", "next-env.d.ts",
    // Separate Capacitor project with its own tooling, emulator profiles and build output.
    "mobile/**"]),
]);
