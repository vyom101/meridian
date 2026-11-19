import type { JobMatch } from "../matching/types";
import { workPolicyLabel, type CareerPreferences } from "./schema";

export type PreferenceJob = {
  title: string; companyName: string; location: string | null; workPolicy: string | null; description: string;
  match?: JobMatch | null;
};
export type FitLabel = "strong_fit" | "fit" | "stretch";
export type JobAssessment = {
  /** Reasons a dealbreaker or hard preference rules this role out. Empty means it stays. */
  setAside: string[];
  /** Preferences this role meets, e.g. "Remote, as you asked". */
  fits: string[];
  /** Facts to confirm before applying: missing evidence, unclear criteria, unstated location or work style. */
  openQuestions: string[];
  label: FitLabel;
};

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (text: string, term: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, "iu").test(text);
const policyOf = (value: string | null): keyof typeof workPolicyLabel | null => {
  const text = (value ?? "").toLowerCase();
  return /remote|work from home|wfh/.test(text) ? "remote" : /hybrid/.test(text) ? "hybrid" : /on-?site|in[- ]office|office/.test(text) ? "onsite" : null;
};

/**
 * Deterministic and explainable: every reason names the exact preference and
 * the job fact it was checked against. Nothing here asks a model to judge fit.
 */
export function assessJob(job: PreferenceJob, preferences: CareerPreferences | null | undefined): JobAssessment {
  const setAside: string[] = [], fits: string[] = [], openQuestions: string[] = [];
  const prefs = preferences;
  const description = job.description.slice(0, 6000);
  if (prefs) {
    for (const keyword of prefs.avoidKeywords) {
      if (mentions(job.title, keyword)) setAside.push(`Title mentions “${keyword}”, one of your dealbreakers`);
      else if (mentions(description, keyword)) setAside.push(`Description mentions “${keyword}”, one of your dealbreakers`);
    }
    for (const company of prefs.avoidCompanies) if (mentions(job.companyName, company)) setAside.push(`${job.companyName} is on your not-interested list`);
    const policy = policyOf(job.workPolicy) ?? policyOf(job.location);
    if (prefs.workPolicies.length) {
      if (!policy) openQuestions.push(`Work style isn’t stated; you asked for ${prefs.workPolicies.map((value) => workPolicyLabel[value].toLowerCase()).join(" or ")}`);
      else if (prefs.workPolicies.includes(policy)) fits.push(`${workPolicyLabel[policy]}, as you asked`);
      else setAside.push(`${workPolicyLabel[policy]}; you asked for ${prefs.workPolicies.map((value) => workPolicyLabel[value].toLowerCase()).join(" or ")}`);
    }
    if (prefs.locations.length && policy !== "remote") {
      const where = job.location?.trim();
      const city = where && prefs.locations.find((location) => mentions(where, location));
      if (!where) openQuestions.push(`Location isn’t stated; you prefer ${prefs.locations.join(", ")}`);
      else if (city) fits.push(`In ${city}, as you asked`);
      else setAside.push(`Based in ${where}, outside ${prefs.locations.join(", ")}`);
    }
    const role = prefs.roles.find((value) => mentions(job.title, value) || mentions(description.slice(0, 600), value));
    if (role) fits.push(`${role} work, as you asked`);
  }
  const match = job.match;
  if (match) {
    if (match.missingSkills.length) openQuestions.push(`No saved evidence yet for ${match.missingSkills.slice(0, 3).join(", ")}`);
    for (const check of match.checks) {
      if (check.status === "unknown") openQuestions.push(`${check.criterion === "experience" ? "Experience" : "Graduation-year"} requirement needs checking: “${check.quote.slice(0, 120)}”`);
      else if (check.status === "unmet" && !check.mandatory) openQuestions.push(`Preferred ${check.criterion} isn’t met: “${check.quote.slice(0, 120)}”`);
    }
    if (match.level === "unknown") openQuestions.push("Seniority isn’t stated; check it suits a student or new graduate");
  }
  const matched = match?.matchedSkills.length ?? 0, missing = match?.missingSkills.length ?? 0;
  const label: FitLabel = !match || matched === 0 || missing > matched || match.eligibility === "needs_review" && match.checks.some((check) => check.mandatory && check.status === "unknown")
    ? "stretch" : match.fitScore >= 70 && matched >= 2 && missing <= 1 && fits.length >= (prefs && (prefs.workPolicies.length || prefs.locations.length) ? 1 : 0) ? "strong_fit" : "fit";
  return { setAside, fits, openQuestions: openQuestions.slice(0, 4), label };
}

export const fitLabelText: Record<FitLabel, string> = { strong_fit: "Strong fit", fit: "Fit", stretch: "Stretch" };

/** "2 had a service bond, 1 was on-site" style summary of what was set aside. */
export function setAsideSummary(reasons: string[][]): string {
  const counts = new Map<string, number>();
  for (const job of reasons) {
    const first = job[0];
    if (!first) continue;
    const key = first.replace(/^(?:Title|Description) mentions “([^”]+)”.*$/, "mention “$1”").replace(/^Based in .*$/, "outside your cities").replace(/^(Remote|Hybrid|On-site);.*$/, (_whole, policy: string) => policy.toLowerCase()).replace(/ is on your not-interested list$/, "");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key, count]) => `${count} ${key}`).join(", ");
}
