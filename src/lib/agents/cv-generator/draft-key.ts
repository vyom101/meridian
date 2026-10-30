import { createHash } from "node:crypto";

/** Arrays preserve source order; only collection timestamps are non-content. */
export function cvDraftFingerprint(value: unknown, evidence = false): string {
  function canonical(input: unknown): unknown {
    if (Array.isArray(input)) return input.map(canonical);
    if (input && typeof input === "object") return Object.fromEntries(Object.entries(input).filter(([key]) => !evidence || key !== "fetched_at").sort(([a],[b])=>a.localeCompare(b)).map(([key, item])=>[key,canonical(item)]));
    return input;
  }
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}
