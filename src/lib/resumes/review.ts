import { atsResumeSchema } from "../agents/cv-generator/schemas";
import { containsTerm } from "../agents/cv-generator/grounding";
import { canonicalTechnology, knownTechnologyNames } from "../github/evidence";
import type { ResumeReview, ResumeReviewContext, ResumeReviewIssue } from "./types";

function sameFacts(left: unknown, right: unknown): boolean {
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") return left === right;
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => sameFacts(a[key], b[key]));
}
function experienceIdentity(value: ResumeReviewContext["profile"]["past_experience"][number]) {
  return [value.company, value.title, value.start_date, value.end_date].join("\u0000");
}
function numbers(value: string) {
  // Keep the following unit with its amount; a dependency version or unrelated count is not a work metric.
  return (value.match(/\d+(?:[.,]\d+)*(?:\s?(?:%|x\b)|\s+[a-z]+)?/gi) ?? []).map((claim) => claim.toLowerCase().replace(/\s/g, ""));
}

/** Deterministic checks catch specific unsupported facts; they do not establish semantic truth. */
export function reviewResumeDraft(value: unknown, context: ResumeReviewContext): ResumeReview {
  const coverage = { percent: 0, matchedKeywords: [] as string[], missingKeywords: [] as string[], totalKeywords: 0 };
  // The score and keyword claims are outputs of this service, never trusted inputs.
  const candidate = value && typeof value === "object" && !Array.isArray(value)
    ? { ...value, ats_match_score: 0, matched_keywords: [] } : value;
  const parsed = atsResumeSchema.safeParse(candidate);
  if (!parsed.success) return { resume: null, canSave: false, coverage, issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), severity: "error", code: "invalid_field", message: issue.message })) };
  const resume = parsed.data;
  const issues: ResumeReviewIssue[] = [];
  const add = (path: string, code: string, message: string, severity: "error" | "warning" = "error") => issues.push({ path, code, message, severity });
  const { profile, repositories } = context;
  const evidenceTech = [...profile.skills, ...repositories.flatMap((repo) => [...repo.languages, ...repo.dependency_frameworks])];
  const supportedTech = new Set(evidenceTech.map(canonicalTechnology));
  const sourceText = `${JSON.stringify(profile)}\n${repositories.map((repo) => `${repo.name}\n${repo.description}\n${repo.readme_summary}\n${repo.readme_content}\n${repo.languages.join(" ")}\n${repo.dependency_frameworks.join(" ")}\n${repo.commit_count} commits`).join("\n")}`;
  const dictionary = [...new Set([...knownTechnologyNames, ...evidenceTech])];
  const seenKeywords = new Set<string>();
  const keywords = dictionary.filter((term) => {
    const key = canonicalTechnology(term);
    if (seenKeywords.has(key) || !containsTerm(context.jobDescription, term)) return false;
    seenKeywords.add(key); return true;
  }).sort((a, b) => context.jobDescription.toLowerCase().indexOf(a.toLowerCase()) - context.jobDescription.toLowerCase().indexOf(b.toLowerCase())).slice(0, 50);
  const displayed = [resume.target_role, resume.summary, ...Object.values(resume.skills_categorized).flat(),
    ...resume.experience.flatMap((entry) => [entry.company, entry.title, ...entry.bullets]),
    ...resume.selected_github_projects.flatMap((project) => [project.name, project.url, ...project.technologies, ...project.bullets]),
    ...resume.education.flatMap((entry) => [entry.degree, entry.institution]),
    ...resume.certifications.flatMap((entry) => [entry.name, entry.issuer, entry.credential_url ?? ""]),
  ].join("\n");
  coverage.matchedKeywords = keywords.filter((term) => supportedTech.has(canonicalTechnology(term)) && containsTerm(displayed, term));
  coverage.missingKeywords = keywords.filter((term) => !coverage.matchedKeywords.includes(term));
  coverage.totalKeywords = keywords.length;
  coverage.percent = keywords.length ? Math.round(100 * coverage.matchedKeywords.length / keywords.length) : 0;

  function narrative(text: string, source: string, path: string) {
    const allowedNumbers = new Set(numbers(source));
    if (numbers(text).some((claim) => !allowedNumbers.has(claim))) add(path, "unsupported_number", "This numeric claim is absent from the saved evidence for this section. Remove it or update your profile evidence.");
    const unsupported = dictionary.filter((term) => containsTerm(text, term) && !containsTerm(source, term));
    if (unsupported.length) add(path, "unsupported_technology", `Saved evidence for this section does not support: ${unsupported.join(", ")}.`);
    const employerClaims = [...text.matchAll(/\b(?:worked|working|interned|employed|internship|engineer|developer)\s+(?:at|for)\s+([^,.;!?\n]+)/gi)];
    const unsupportedEmployer = employerClaims.some((match) => !profile.past_experience.some((entry) => containsTerm(source, entry.company) && (match[1].toLowerCase() === entry.company.toLowerCase() || match[1].toLowerCase().startsWith(`${entry.company.toLowerCase()} `))));
    const qualificationTerms = ["PhD", "Ph.D", "MBA", "M.Tech", "M.Sc", "B.Tech", "B.Sc", "master's degree", "bachelor's degree", "doctorate"];
    const unsupportedDegree = qualificationTerms.some((term) => containsTerm(text, term) && !containsTerm(source, term));
    const unsupportedCertificate = /\b(?:certified|certification|certificate)\b/i.test(text) && !profile.certificates.some((entry) => containsTerm(source, entry.name) && containsTerm(text, entry.name));
    if (unsupportedEmployer || unsupportedDegree || unsupportedCertificate) add(path, "unsupported_identity", "This employer or qualification claim is absent from the saved evidence. Use the exact saved facts or update your profile.");
    if (!source.includes(text)) add(path, "unverified_prose", "This wording has not been verified for meaning. Check that every claim accurately reflects your saved evidence.", "warning");
  }
  if (resume.target_role !== context.targetRole) add("target_role", "unsupported_identity", "Use this application's saved target role.");
  narrative(resume.summary, sourceText, "summary");
  for (const [category, skills] of Object.entries(resume.skills_categorized)) skills.forEach((skill, index) => {
    if (!supportedTech.has(canonicalTechnology(skill))) add(`skills_categorized.${category}.${index}`, "unsupported_technology", `${skill} is absent from your saved skills and repository technologies.`);
  });
  const usedExperience = new Set<string>();
  resume.experience.forEach((entry, index) => {
    const path = `experience.${index}`, key = experienceIdentity(entry);
    const source = profile.past_experience.find((item) => experienceIdentity(item) === key);
    if (!source) add(path, "unsupported_identity", "Employer, role and dates must match saved experience. Change these facts in your profile.");
    if (usedExperience.has(key)) add(path, "duplicate_entry", "Select each saved experience only once.");
    usedExperience.add(key);
    if (source) entry.bullets.forEach((text, i) => narrative(text, JSON.stringify(source), `${path}.bullets.${i}`));
  });
  const usedProjects = new Set<string>();
  resume.selected_github_projects.forEach((project, index) => {
    const path = `selected_github_projects.${index}`;
    const source = repositories.find((repo) => repo.html_url === project.url && repo.name === project.name);
    if (!source) add(path, "unsupported_identity", "Project name and link must match a cached public repository.");
    if (usedProjects.has(project.url)) add(path, "duplicate_entry", "Select each repository only once.");
    usedProjects.add(project.url);
    if (!source) return;
    const supported = new Set([...source.languages, ...source.dependency_frameworks].map(canonicalTechnology));
    project.technologies.forEach((tech, i) => { if (!supported.has(canonicalTechnology(tech))) add(`${path}.technologies.${i}`, "unsupported_technology", `${tech} is absent from this repository's saved technologies.`); });
    const text = `${source.name}\n${source.description}\n${source.readme_summary}\n${source.readme_content}\n${source.manifests.map((file) => file.content).join("\n")}\n${source.languages.join(" ")}\n${source.dependency_frameworks.join(" ")}\n${source.commit_count} commits`;
    project.bullets.forEach((bullet, i) => narrative(bullet, text, `${path}.bullets.${i}`));
  });
  for (const [section, source] of [["education", profile.education], ["certifications", profile.certificates]] as const) {
    const seen = new Set<string>();
    resume[section].forEach((entry, index) => {
      if (!source.some((fact) => sameFacts(entry, fact))) add(`${section}.${index}`, "unsupported_identity", "These qualification facts must match your saved profile. Edit your profile to change them.");
      const key = JSON.stringify(entry);
      if (seen.has(key)) add(`${section}.${index}`, "duplicate_entry", "Select each saved qualification only once.");
      seen.add(key);
    });
  }
  return { resume: { ...resume, ats_match_score: coverage.percent, matched_keywords: coverage.matchedKeywords.slice(0, 15) }, canSave: !issues.some((issue) => issue.severity === "error"), issues, coverage };
}
