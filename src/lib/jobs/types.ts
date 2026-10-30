import type { JobMatch } from "../matching/types";

export type EmployerProvider = "ashby" | "greenhouse";
export type SearchProvider = "jooble" | "serpapi";
export type PublicJobProvider = EmployerProvider | SearchProvider;
export type JobFeed = { provider: EmployerProvider; board: string; companyName: string; domain: string };
export type JobSearch = { query?: string; location?: string; page?: number };
export type DiscoveredJob = {
  externalId: string; title: string; companyName: string; companyDomain: string | null;
  description: string; location: string | null; workPolicy: "remote" | "hybrid" | "onsite" | null;
  keywords: string[]; applyUrl: string; sourceUrl: string;
};
export type JobBatch = { provider: PublicJobProvider; board: string; jobs: DiscoveredJob[]; complete: boolean; fetchedAt: Date };
export type JobLease = { provider: PublicJobProvider; board: string; leaseId: string };
export type PublicJob = {
  id: string; title: string; companyName: string; companyId: string;
  description: string; location: string | null; workPolicy: string | null; keywords: string[];
  applyUrl: string; sourceUrl: string; source: string; lastVerifiedAt: string; isOpen: boolean;
  match?: JobMatch;
  needsRecheck?: boolean;
};
export type JobsResponse = { jobs: PublicJob[]; errors: string[]; refreshedAt: string };

export class JobsError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 400) { super(message); }
}

export const sourceLabel = (provider: string) => ({ company: "Company posting", ashby: "Ashby", greenhouse: "Greenhouse", jooble: "Jooble", serpapi: "Google Jobs via SerpApi", manual: "Manual" })[provider] ?? "Employer";
