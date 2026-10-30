import { createJobsService } from "../../jobs/service";
import type { JobSearch } from "../../jobs/types";
import { ScoutError } from "./errors";

export function createWriteThroughScoutJobs(dependencies: Parameters<typeof createJobsService>[0]) {
  return { async refresh(userId: string, search: JobSearch) {
    let writeFailed = false;
    const saveFailure = () => new ScoutError("SCOUT_WRITE_FAILED", "New job discoveries could not be saved. No unsaved discovery result was returned.");
    // The ordinary job explorer can return older saved jobs after a failed refresh.
    // Combined Scout has a stricter all-discoveries-before-response contract.
    const jobs = createJobsService({ ...dependencies, store: { ...dependencies.store,
      async writeBatch(...args) {
        try { await dependencies.store.writeBatch(...args); }
        catch (error) { writeFailed = true; throw error; }
      },
    } });
    let result;
    try { result = await jobs.refresh(userId, search); }
    catch (error) { if (writeFailed) throw saveFailure(); throw error; }
    if (writeFailed) throw saveFailure();
    return result;
  } };
}
