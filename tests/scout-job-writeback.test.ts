import { describe, expect, it } from "vitest";
import { createWriteThroughScoutJobs } from "../src/lib/agents/scout/jobs";
import { scoutUserId } from "./fixtures/scout";
import type { JobsStore } from "../src/lib/jobs/store";
import { JobsError } from "../src/lib/jobs/types";

describe("combined Scout job write-back", () => {
  it("fails the combined workflow when job ingestion catches a database-save failure", async () => {
    const store: JobsStore = {
      async querySaved() { return []; },
      async claim(provider, board) { return { provider, board, leaseId: "11000000-0000-4000-8000-000000000013" }; },
      async release() {}, async writeBatch() { throw Error("private database failure"); },
    };
    const jobs = createWriteThroughScoutJobs({ store, feeds: [{ provider: "ashby", board: "employer", domain: "employer.com", companyName: "Employer" }], keys: {},
      fetchEmployer: async () => ({ provider: "ashby", board: "employer", jobs: [], complete: true, fetchedAt: new Date() }),
    });
    await expect(jobs.refresh(scoutUserId, { location: "Mumbai" })).rejects.toMatchObject({ code: "SCOUT_WRITE_FAILED" });
  });
  it("does not let a later provider quota failure hide a failed job write", async () => {
    const store: JobsStore = {
      async querySaved() { return []; },
      async claim(provider, board) { if (provider === "serpapi") throw new JobsError("JOB_SEARCH_LIMIT", "Search limit reached", 429); return { provider, board, leaseId: "11000000-0000-4000-8000-000000000013" }; },
      async release() {}, async writeBatch() { throw Error("private database failure"); },
    };
    const jobs = createWriteThroughScoutJobs({ store, feeds: [], keys: { jooble: "configured-key", serpapi: "configured-key" }, fetchSearch: async () => ({ provider: "jooble", jobs: [], complete: false, fetchedAt: new Date() }) });
    await expect(jobs.refresh(scoutUserId, { query: "developer", location: "Mumbai" })).rejects.toMatchObject({ code: "SCOUT_WRITE_FAILED" });
  });
});
