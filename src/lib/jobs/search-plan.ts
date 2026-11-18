import { z } from "zod";

/**
 * How the assistant goes and fetches the jobs a student asks for. The model only
 * plans provider searches; it never invents listings. Every result shown is a
 * saved listing from a provider, ranked against the student's own request.
 */
const query = z.string().trim().min(2).max(120);
export const jobSearchPlanSchema = z.strictObject({
  /** 1-3 short provider queries, most specific first (e.g. "React frontend intern", "frontend developer intern"). */
  queries: z.array(query).min(1).max(3),
  location: z.string().trim().min(2).max(100).nullable(),
  work_policy: z.enum(["remote", "hybrid", "onsite"]).nullable(),
  level: z.enum(["internship", "entry_level", "any"]),
  /** Skills the student said the role must use; they rank results, they do not filter them. */
  must_have_skills: z.array(z.string().trim().min(1).max(60)).max(6),
});
export type JobSearchPlan = z.infer<typeof jobSearchPlanSchema>;

/** Used when no model is available: the parsed intent becomes a single search. */
export function fallbackSearchPlan(intent: { jobQuery: string | null; location: string | null; workPolicy: "remote" | "hybrid" | "onsite" | null }, text: string): JobSearchPlan {
  const level = /\b(?:intern(?:ship)?s?|trainee)\b/i.test(text) ? "internship" : /\b(?:fresher|entry[- ]level|graduate|junior|new grad)\b/i.test(text) ? "entry_level" : "any";
  return { queries: [intent.jobQuery ?? text.slice(0, 120)], location: intent.location, work_policy: intent.workPolicy, level, must_have_skills: [] };
}

/** Provider wording for a level, unless the query already says it. */
export function providerQuery(value: string, level: JobSearchPlan["level"]) {
  if (level === "internship" && !/\b(?:intern(?:ship)?|trainee|apprentice)\b/i.test(value)) return `${value} intern`.slice(0, 200);
  if (level === "entry_level" && !/\b(?:fresher|entry[- ]level|graduate|junior|new grad)\b/i.test(value)) return `${value} fresher`.slice(0, 200);
  return value;
}

type ListingText = { title: string; location: string | null; workPolicy: string | null; description?: string | null };
const policyPattern = { remote: /\b(?:remote|work from home|wfh|anywhere)\b/i, hybrid: /\bhybrid\b/i, onsite: /\b(?:on-?site|in[- ]office|work from office)\b/i } as const;

/**
 * "kept" when the listing states the wanted work style, "unknown" when it
 * doesn't say (most search-engine listings), "mismatch" only when it clearly
 * states a different one. Unknown is shown with a note, never dropped.
 */
export function workPolicyFit(job: ListingText, wanted: JobSearchPlan["work_policy"]): "kept" | "unknown" | "mismatch" {
  if (!wanted) return "kept";
  if (job.workPolicy) return job.workPolicy === wanted ? "kept" : "mismatch";
  const text = `${job.title}\n${job.location ?? ""}\n${(job.description ?? "").slice(0, 1500)}`;
  if (policyPattern[wanted].test(text)) return "kept";
  return (Object.keys(policyPattern) as (keyof typeof policyPattern)[]).some((policy) => policy !== wanted && policyPattern[policy].test(`${job.title}\n${job.location ?? ""}`)) ? "mismatch" : "unknown";
}

export const workPolicyWords = { remote: "remote", hybrid: "hybrid", onsite: "on-site" } as const;
