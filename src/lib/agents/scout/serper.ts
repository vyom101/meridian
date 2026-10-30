import { z } from "zod";
import { ScoutError } from "./errors";
import { publicSourceUrl } from "./evidence";
import { postDiscoveryJson, type DiscoveryHttpOptions } from "./discovery-http";
import type { ScoutDiscovery } from "./service";

const resultSchema = z.object({ organic: z.array(z.object({
  title: z.string().trim().min(1).max(10_000), link: z.url().max(2000), snippet: z.string().max(50_000).optional(),
  attributes: z.record(z.string().max(200), z.string().max(10_000)).optional(),
})).max(10) });
const failed = (status?: number) => new ScoutError("SCOUT_DISCOVERY_FAILED", status === 401 || status === 403
  ? "Serper rejected the search key. Check SERPER_API_KEY and access in your Serper account."
  : status === 402 ? "Serper search credits are unavailable. Check your Serper dashboard before retrying."
  : status === 429 ? "Serper reached its rate or credit limit. Check your remaining credits or wait before retrying."
  : "Serper search could not return valid public sources. Check its availability and retry.");

export function createSerperDiscovery(options: DiscoveryHttpOptions): ScoutDiscovery {
  return { supportsPagination: true, async search(value, settings) {
    const q = z.string().trim().min(3).max(4000).parse(value);
    const limit = z.union([z.literal(5), z.literal(10)]).parse(settings?.limit ?? 5);
    const page = z.union([z.literal(1), z.literal(2)]).parse(settings?.page ?? 1);
    const key = options.apiKey?.trim();
    if (!key) throw new ScoutError("SCOUT_MISSING_CONFIGURATION", "Set SERPER_API_KEY to enable Serper company, contact and alumni discovery.");
    try {
      const raw = await postDiscoveryJson("https://google.serper.dev/search", { q, gl: "in", hl: "en", num: limit, ...(page === 2 ? { page } : {}) }, { "X-API-KEY": key }, options, failed);
      const parsed = resultSchema.parse(raw);
      const sources = parsed.organic.map((item) => ({
        url: publicSourceUrl(item.link), title: item.title.slice(0, 500),
        content: [item.title, item.snippet, ...Object.entries(item.attributes ?? {}).map(([name, value]) => `${name}: ${value}`)].filter(Boolean).join("\n").slice(0, 25_000),
      }));
      return [...new Map(sources.map((source) => [source.url, source])).values()].slice(0, limit);
    } catch (error) { throw error instanceof ScoutError && error.code === "SCOUT_DISCOVERY_FAILED" ? error : failed(); }
  } };
}
