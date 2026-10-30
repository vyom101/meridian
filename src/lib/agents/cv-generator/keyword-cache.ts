import type { GenerationInput } from "./schemas";
import { createHash } from "node:crypto";

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Bump this version when the keyword prompt or validation contract changes.
export function cvKeywordNamespace(settings: { provider: string; model: string; apiKey: string }) {
  return digest(["cv-keywords-v1", settings.provider, settings.model, settings.apiKey]);
}
export function createCvKeywordCache({ now = Date.now, maxEntries = 100 }: { now?: () => number; maxEntries?: number } = {}) {
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 500) throw Error("Invalid keyword cache capacity.");
  const entries = new Map<string, { result: Promise<string[]>; expiresAt: number }>();
  return { async load(namespace: string, studentId: string, input: GenerationInput, extract: () => Promise<string[]>) {
    const key = digest([namespace, studentId, input.target_role, input.job_description]);
    for (const [id, entry] of entries) if (entry.expiresAt <= now()) entries.delete(id);
    const existing = entries.get(key);
    if (existing) return [...await existing.result];
    if (entries.size >= maxEntries) {
      const completed = [...entries].find(([, entry]) => Number.isFinite(entry.expiresAt));
      if (completed) entries.delete(completed[0]);
      else return [...await extract()]; // Never retain an unbounded set of pending producers.
    }
    const entry = { result: Promise.resolve().then(extract).then((keywords) => [...keywords]), expiresAt: Infinity };
    entries.set(key, entry);
    try {
      const value = await entry.result;
      entry.expiresAt = now() + 15 * 60_000;
      return [...value];
    } catch (error) {
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    }
  } };
}
