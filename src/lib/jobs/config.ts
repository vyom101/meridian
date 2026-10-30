import { isIP } from "node:net";
import { z } from "zod";
import { JobsError, type JobFeed } from "./types";

const boardSlug = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/);
const reservedHost = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|invalid|test|example)$/i;

export function publicHttpsUrl(value: string): string {
  if (typeof value !== "string" || value.length > 4096 || /[\u0000-\u0020\\]/.test(value)) throw new JobsError("INVALID_JOB_URL", "A public HTTPS job link is required.");
  let url: URL;
  try { url = new URL(value); } catch { throw new JobsError("INVALID_JOB_URL", "A public HTTPS job link is required."); }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || isIP(hostname) || hostname.includes(":") || !hostname.includes(".") || reservedHost.test(hostname) || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(hostname)) {
    throw new JobsError("INVALID_JOB_URL", "A public HTTPS job link is required.");
  }
  return url.href;
}

export function canonicalApplyUrl(value: string): string {
  const url = new URL(publicHttpsUrl(value));
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) if (/^utm_/i.test(key) || /^(ref|referrer|referral|source|gh_src|trk|trackingid)$/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
  return url.href;
}

export const jobFeedSchema = z.object({
  provider: z.enum(["ashby", "greenhouse"]), board: boardSlug,
  companyName: z.string().trim().min(1).max(160),
  domain: z.string().trim().min(3).max(253).transform((value, ctx) => {
    try {
      if (/[/:?#@]/.test(value)) throw new Error("not a domain");
      return new URL(publicHttpsUrl(`https://${value.toLowerCase()}`)).hostname.replace(/^www\./, "");
    } catch { ctx.addIssue({ code: "custom", message: "A public employer domain is required." }); return z.NEVER; }
  }),
}).strict();

// Live public boards verified on 21 October 2026; no API key or sample listings.
export const defaultJobFeeds: JobFeed[] = [
  { provider: "ashby", board: "supabase", companyName: "Supabase", domain: "supabase.com" },
  { provider: "ashby", board: "linear", companyName: "Linear", domain: "linear.app" },
];

export function readJobFeeds(value = process.env.JOB_FEEDS_JSON): JobFeed[] {
  if (value === undefined || value.trim() === "") return defaultJobFeeds.map((feed) => ({ ...feed }));
  try {
    if (value.length > 12_000) throw new Error("oversized");
    const feeds = z.array(jobFeedSchema).max(8).parse(JSON.parse(value));
    if (new Set(feeds.map((feed) => `${feed.provider}:${feed.board}`)).size !== feeds.length) throw new Error("duplicate");
    return feeds;
  } catch { throw new JobsError("JOB_FEEDS_INVALID", "Job sources are not configured correctly. Check JOB_FEEDS_JSON.", 503); }
}

export const jobSearchSchema = z.object({
  query: z.string().trim().max(200).optional(), location: z.string().trim().max(120).optional(),
  page: z.number().int().min(1).max(100).default(1),
}).strict();

export function configuredSearchKeys(env: NodeJS.ProcessEnv = process.env) {
  const key = (value: string | undefined) => {
    if (!value?.trim()) return undefined;
    if (!/^[A-Za-z0-9_-]{8,256}$/.test(value.trim())) throw new JobsError("JOB_SEARCH_CONFIG_INVALID", "Job search credentials are not configured correctly.", 503);
    return value.trim();
  };
  return { jooble: key(env.JOOBLE_API_KEY), serpapi: key(env.SERPAPI_API_KEY) };
}

export const joobleMarkets = {
  in: { endpoint: "https://in.jooble.org/api/", location: "India", registration: "https://in.jooble.org/api/about" },
  us: { endpoint: "https://jooble.org/api/", location: "United States", registration: "https://jooble.org/api/about" },
} as const;
export type JoobleCountry = keyof typeof joobleMarkets;
export function readJoobleCountry(value = process.env.JOOBLE_API_COUNTRY): JoobleCountry {
  const parsed = z.enum(["in", "us"]).safeParse(value?.trim().toLowerCase() || "in");
  if (!parsed.success) throw new JobsError("JOOBLE_COUNTRY_INVALID", "Set JOOBLE_API_COUNTRY to in or us to match the country that issued the API key.", 503);
  return parsed.data;
}
