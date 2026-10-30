import { z } from "zod";
import { ScoutError } from "./errors";
import { publicSourceUrl } from "./evidence";
import type { ScoutDiscovery } from "./service";
import { postDiscoveryJson, type DiscoveryHttpOptions } from "./discovery-http";

const resultSchema = z.object({ success: z.literal(true), data: z.object({ web: z.array(z.object({ url: z.url().max(2000), title: z.string().max(10_000).optional(), description: z.string().max(50_000).optional(), markdown: z.string().max(500_000).optional() })).max(10) }) });
const failed = () => new ScoutError("SCOUT_DISCOVERY_FAILED", "Public discovery failed or returned invalid, oversized or incomplete source data.");
export function createFirecrawlDiscovery(options: DiscoveryHttpOptions): ScoutDiscovery {
  return { supportsPagination: false, async search(query, settings) {
    z.string().trim().min(3).max(4000).parse(query);
    const limit = z.union([z.literal(5), z.literal(10)]).parse(settings?.limit ?? 5);
    if (settings?.page && settings.page !== 1) throw new ScoutError("SCOUT_UNSUPPORTED_PAGE", "This public search provider does not support numbered pages.");
    if (!options.apiKey?.trim()) throw new ScoutError("SCOUT_MISSING_CONFIGURATION", "Set FIRECRAWL_API_KEY to enable live Scout discovery.");
    try {
      const raw = await postDiscoveryJson("https://api.firecrawl.dev/v2/search", { query, limit, sources: ["web"], scrapeOptions: { formats: ["markdown"] } }, { Authorization: `Bearer ${options.apiKey}` }, options, failed);
      const parsed = resultSchema.parse(raw);
      if (parsed.data.web.length > limit) throw failed();
      return parsed.data.web.map((item) => ({ url: publicSourceUrl(item.url), title: (item.title ?? "").slice(0, 500), content: [item.title ?? "", item.description ?? "", item.markdown ?? ""].filter(Boolean).join("\n").slice(0, 25_000) }));
    } catch { throw failed(); }
  } };
}
