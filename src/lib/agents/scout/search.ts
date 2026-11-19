import { createHash } from "node:crypto";
import { z } from "zod";
import { createFirecrawlDiscovery } from "./discovery";
import { createSerperDiscovery } from "./serper";
import { createDeepSeekDiscovery } from "./deepseek";
import { ScoutError } from "./errors";
import type { DiscoveryHttpOptions } from "./discovery-http";
import type { ScoutDiscovery } from "./service";
import type { ScoutSource } from "./schemas";

export function readScoutSearchConfig(env: Record<string, string | undefined> = process.env) {
  const parsed = z.enum(["serper", "firecrawl", "deepseek"]).safeParse(env.SCOUT_SEARCH_PROVIDER?.trim() || "serper");
  if (!parsed.success) throw new ScoutError("SCOUT_MISSING_CONFIGURATION", "Set SCOUT_SEARCH_PROVIDER to deepseek, serper or firecrawl.");
  const provider = parsed.data;
  const keyName = provider === "deepseek" ? "DEEPSEEK_API_KEY" : provider === "serper" ? "SERPER_API_KEY" : "FIRECRAWL_API_KEY";
  return { provider, keyName, apiKey: env[keyName]?.trim() || undefined };
}

/** Worker-local public evidence only; identity, database writes and agent results are never cached. */
export function createScoutSearchCache({ now = Date.now, maxEntries = 100 }: { now?: () => number; maxEntries?: number } = {}) {
  z.number().int().min(1).max(500).parse(maxEntries);
  const entries = new Map<string, { result: Promise<ScoutSource[]>; expiresAt: number }>();
  return { async load(key: string, search: () => Promise<ScoutSource[]>) {
    const existing = entries.get(key);
    if (existing && existing.expiresAt > now()) {
      entries.delete(key); entries.set(key, existing);
      return structuredClone(await existing.result);
    }
    entries.delete(key);
    if (entries.size >= maxEntries) entries.delete(entries.keys().next().value!);
    const entry = { result: Promise.resolve().then(search), expiresAt: Infinity };
    entries.set(key, entry);
    try {
      const sources = await entry.result;
      entry.expiresAt = now() + 15 * 60_000;
      return structuredClone(sources);
    } catch (error) { if (entries.get(key) === entry) entries.delete(key); throw error; }
  } };
}
const publicSearchCache = createScoutSearchCache();

export function createScoutDiscovery(env: Record<string, string | undefined> = process.env, options: Omit<DiscoveryHttpOptions, "apiKey"> & { cache?: ReturnType<typeof createScoutSearchCache> } = {}): ScoutDiscovery {
  const config = readScoutSearchConfig(env);
  const { cache = publicSearchCache, ...transport } = options;
  const deepseek = () => createDeepSeekDiscovery({ ...transport, apiKey: env.DEEPSEEK_API_KEY?.trim() || undefined, model: env.DEEPSEEK_SCOUT_MODEL?.trim() || env.DEEPSEEK_MODEL?.trim() || "deepseek-flash" });
  const primary = config.provider === "deepseek" ? deepseek()
    : config.provider === "serper" ? createSerperDiscovery({ ...transport, apiKey: config.apiKey }) : createFirecrawlDiscovery({ ...transport, apiKey: config.apiKey });
  // Serper finds LinkedIn profiles far better, but its credits are finite: when it fails or runs
  // out, keep searching through DeepSeek instead of stopping the student's request.
  const fallback = config.provider === "serper" && env.DEEPSEEK_API_KEY?.trim() ? deepseek() : null;
  const upstream: ScoutDiscovery = !fallback ? primary : { supportsPagination: primary.supportsPagination, async search(query, settings) {
    try { return await primary.search(query, settings); }
    catch (error) {
      if (!(error instanceof ScoutError) || !["SCOUT_DISCOVERY_FAILED", "SCOUT_MISSING_CONFIGURATION"].includes(error.code)) throw error;
      return fallback.search(query, settings);
    }
  } };
  return { supportsPagination: upstream.supportsPagination, async search(value, settings) {
    const query = z.string().trim().min(3).max(4000).parse(value);
    const limit = z.union([z.literal(5), z.literal(10)]).parse(settings?.limit ?? 5);
    const page = z.union([z.literal(1), z.literal(2)]).parse(settings?.page ?? 1);
    const key = createHash("sha256").update(JSON.stringify([config.provider, config.apiKey ?? "", query, limit, page])).digest("hex");
    return cache.load(key, () => upstream.search(query, { limit, page }));
  } };
}
