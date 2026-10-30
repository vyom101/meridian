import { canonicalTechnology, knownTechnologyNames } from "../github/evidence";
import { extractRequirements } from "./requirements";
import type { ExperienceDuration, JobMatch, MatchCheck, MatchingJob, MatchingOptions, SkillSource, StudentMatchEvidence } from "./types";

function monthBoundary(value: string | null, end: boolean, now: Date): number | null {
  if (end && value && /^(present|current|ongoing)$/i.test(value.trim())) return now.getUTCFullYear() * 12 + now.getUTCMonth();
  const match = value?.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (!match) return null;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3] ?? 1);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (year < 1950 || month < 1 || month > 12 || day < 1 || day > days) return null;
  const index = year * 12 + month - 1;
  const current = now.getUTCFullYear() * 12 + now.getUTCMonth();
  if (index > current || (index === current && day > now.getUTCDate())) return null;
  // Month-only dates include the stated end month. Day dates count whole months only.
  return Math.min(current, index + (end ? (!match[3] || day === days ? 1 : 0) : (day > 1 ? 1 : 0)));
}

export function experienceDuration(evidence: StudentMatchEvidence, now = new Date()): ExperienceDuration {
  if (!evidence.profile) return { months: 0, unknown: true };
  const intervals: Array<[number, number]> = [];
  let unknown = false;
  for (const item of evidence.profile.past_experience) {
    const start = monthBoundary(item.start_date, false, now), end = monthBoundary(item.end_date, true, now);
    if (start === null || end === null || end < start) { unknown = true; continue; }
    intervals.push([start, end]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of intervals) {
    const last = merged.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return { months: merged.reduce((sum, [start, end]) => sum + end - start, 0), unknown };
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function mentioned(text: string, skill: string): boolean {
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegex(skill)}(?![A-Za-z0-9])`, "i").test(text);
}
function repositoryUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "github.com" && !url.port && !url.username && !url.password
      && /^\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/?$/.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

function matchOne(job: MatchingJob, evidence: StudentMatchEvidence, duration: ExperienceDuration): JobMatch {
  const extracted = extractRequirements(job);
  const checks: MatchCheck[] = extracted.requirements.map((requirement) => {
    if (requirement.kind === "experience") {
      const status = duration.months >= requirement.minMonths ? "met" : duration.unknown ? "unknown" : "unmet";
      return { criterion: "experience", status, requirement: `At least ${requirement.minMonths} months of experience`, quote: requirement.quote, mandatory: requirement.mandatory,
        evidence: `${duration.months} non-overlapping whole months in saved experience.${duration.unknown ? " Some dates are missing or ambiguous; total experience is unknown." : ""}` };
    }
    return { criterion: "graduation", status: evidence.graduationYear === null ? "unknown" : requirement.years.includes(evidence.graduationYear) ? "met" : "unmet",
      requirement: `Graduation year: ${requirement.years.join(", ")}`, quote: requirement.quote, mandatory: requirement.mandatory,
      evidence: evidence.graduationYear === null ? "No saved graduation year." : `Saved graduation year: ${evidence.graduationYear}.` };
  });
  const mandatory = checks.filter((entry) => entry.mandatory);
  const eligibility = mandatory.some((entry) => entry.status === "unmet") ? "does_not_meet"
    : mandatory.length > 0 && mandatory.every((entry) => entry.status === "met") && extracted.warnings.length === 0 ? "meets_checked" : "needs_review";
  const requiredSkills = knownTechnologyNames.filter((skill) => mentioned(`${job.title}\n${job.description}`, skill));
  const sources = new Map<string, SkillSource[]>();
  const addSource = (skill: string, source: SkillSource) => {
    const key = canonicalTechnology(skill), current = sources.get(key) ?? [];
    if (!current.some((item) => item.kind === source.kind && item.url === source.url)) current.push(source);
    sources.set(key, current);
  };
  for (const skill of evidence.profile?.skills ?? []) addSource(skill, { kind: "profile", label: "Saved profile", url: null });
  for (const repo of evidence.repositories) {
    const url = repositoryUrl(repo.html_url);
    if (!url) continue;
    for (const skill of [...repo.languages, ...repo.dependency_frameworks]) addSource(skill, { kind: "github", label: repo.name, url });
  }
  const matchedSkills = requiredSkills.flatMap((skill) => {
    const found = sources.get(canonicalTechnology(skill));
    return found ? [{ skill, sources: found }] : [];
  });
  const missingSkills = requiredSkills.filter((skill) => !sources.has(canonicalTechnology(skill)));
  // Documented ordering only: 80 points for skill coverage, 20 for checked criteria.
  const skillScore = requiredSkills.length ? matchedSkills.length / requiredSkills.length * 80 : 0;
  const checkedScore = mandatory.length ? mandatory.filter((entry) => entry.status === "met").length / mandatory.length * 20 : 0;
  return { level: extracted.level, fitScore: Math.round(skillScore + checkedScore), eligibility, checks, matchedSkills, missingSkills,
    warnings: ["Fit score is an ordering heuristic: skill coverage (80 points) and checked criteria (20 points), not a hiring probability.",
      "Only literal experience and graduation criteria are checked; this does not establish full hiring eligibility.",
      "Profile skills are declarations; repository technologies indicate cached language/dependency evidence, not proficiency.", ...extracted.warnings] };
}

export function rankJobs<T extends MatchingJob>(jobs: T[], evidence: StudentMatchEvidence, options: MatchingOptions = {}, now = new Date()): Array<T & { match: JobMatch }> {
  const duration = experienceDuration(evidence, now);
  const level = options.level ?? "student";
  return jobs.map((job) => ({ ...job, match: matchOne(job, evidence, duration) }))
    .filter(({ match }) => (level === "all" || (level === "student" ? match.level !== "experienced" : match.level === level))
      && (options.showIneligible || match.eligibility !== "does_not_meet"))
    .sort((a, b) => b.match.fitScore - a.match.fitScore);
}
