import { createHash } from "node:crypto";
import { z } from "zod";
import { jobSearchSchema, joobleMarkets, type JoobleCountry } from "./config";
import { fetchEmployerFeed, fetchSearchPage } from "./providers";
import type { JobsStore } from "./store";
import { JobsError, sourceLabel, type JobBatch, type JobFeed, type JobSearch, type JobsResponse, type SearchProvider } from "./types";

type Dependencies = {
  store: JobsStore; feeds: JobFeed[]; keys: Partial<Record<SearchProvider, string>>; joobleCountry?: JoobleCountry;
  now?: () => Date; fetchEmployer?: typeof fetchEmployerFeed; fetchSearch?: typeof fetchSearchPage;
};

export function createJobsService(dependencies: Dependencies) {
  const { store, feeds, keys } = dependencies;
  const now = dependencies.now ?? (() => new Date());
  const fetchEmployer = dependencies.fetchEmployer ?? fetchEmployerFeed;
  const fetchSearch = dependencies.fetchSearch ?? fetchSearchPage;
  return {
    /**
     * Scheduled re-check of every configured employer board. A board is the
     * employer's complete list, so roles it no longer lists are closed and drop
     * out of every student's openings. Search-engine copies are not re-queried
     * here (they are paid, per-account searches); they expire after 24 hours.
     */
    async refreshEmployerBoards(): Promise<{ boards: number; refreshed: number; skipped: number; failed: number }> {
      const result = { boards: feeds.length, refreshed: 0, skipped: 0, failed: 0 };
      for (const feed of feeds) {
        let lease;
        try {
          lease = await store.claim(feed.provider, feed.board, null, now());
          if (!lease) { result.skipped++; continue; }
          await store.writeBatch(lease, await fetchEmployer(feed), null);
          result.refreshed++;
        } catch { result.failed++; }
        finally { if (lease) { try { await store.release(lease); } catch { /* The lease expires automatically. */ } } }
      }
      return result;
    },
    async list(value: JobSearch): Promise<JobsResponse> {
      return { jobs: await store.querySaved(jobSearchSchema.parse(value)), errors: [], refreshedAt: now().toISOString() };
    },
    async refresh(userId: string, value: JobSearch): Promise<JobsResponse> {
      z.uuid().parse(userId);
      const search = jobSearchSchema.parse(value);
      // This first read is mandatory even when the caller explicitly requests refresh.
      let saved = await store.querySaved(search);
      const errors: string[] = [];
      let limitError: JobsError | undefined;
      async function ingest(provider: JobBatch["provider"], board: string, fetchBatch: () => Promise<JobBatch>) {
        let lease;
        try {
          lease = await store.claim(provider, board, userId, now());
          if (!lease) return;
          const batch = await fetchBatch();
          try { await store.writeBatch(lease, batch, userId); }
          catch { throw new JobsError("JOB_SAVE_FAILED", "New jobs could not be saved. Saved jobs remain available; retry after checking the database.", 503); }
        } catch (error) {
          if (error instanceof JobsError && error.status === 429) limitError = error;
          errors.push(error instanceof JobsError ? error.message : `${sourceLabel(provider)} could not refresh jobs. Saved jobs remain available.`);
        } finally {
          if (lease) { try { await store.release(lease); } catch { /* The durable lease also expires automatically. */ } }
        }
      }
      if (search.query) {
        const board = createHash("sha256").update(JSON.stringify({ query: search.query.toLowerCase(), location: (search.location || "India").toLowerCase() })).digest("hex");
        if (keys.jooble) {
          const country = dependencies.joobleCountry ?? "in";
          const joobleBoard = createHash("sha256").update(JSON.stringify({ country, query: search.query.toLowerCase(), location: (search.location || joobleMarkets[country].location).toLowerCase() })).digest("hex");
          await ingest("jooble", joobleBoard, async () => ({ ...await fetchSearch("jooble", search, keys.jooble!, undefined, dependencies.joobleCountry), board: joobleBoard }));
          saved = await store.querySaved(search);
        }
        if (keys.serpapi && (!keys.jooble || saved.length < 5)) {
          await ingest("serpapi", board, async () => ({ ...await fetchSearch("serpapi", search, keys.serpapi!), board }));
        }
      }
      // Employer boards also serve as the no-key discovery path and have their own TTL.
      for (const feed of feeds) await ingest(feed.provider, feed.board, () => fetchEmployer(feed));
      saved = await store.querySaved(search);
      if (limitError && !saved.length) throw limitError;
      return { jobs: saved, errors: [...new Set(errors)], refreshedAt: now().toISOString() };
    },
  };
}
