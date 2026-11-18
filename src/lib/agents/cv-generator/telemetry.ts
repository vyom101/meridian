import type { GroundingReason } from "./errors";

/** accepted: first draft passed; repaired: the one correction passed; source_only: both rejected, profile-only draft used. */
export type GroundingOutcome = { outcome: "accepted" | "repaired" | "source_only"; reasons: GroundingReason[] };

/**
 * One anonymous line per CV generation so the fallback rate and its causes can be
 * read from runtime logs (search "cv_grounding"). It never includes a student,
 * job, resume text or the rejected term.
 */
export function logGroundingOutcome(value: GroundingOutcome) {
  console.info(JSON.stringify({ event: "cv_grounding", ...value }));
}
