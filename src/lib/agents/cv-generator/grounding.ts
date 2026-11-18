import { canonicalTechnology, knownTechnologyNames } from "../../github/evidence";
import { CvGenerationError, type GroundingReason } from "./errors";
import { atsResumeSchema, keywordsSchema, resumeModelSchema, type AtsResume, type GenerationInput, type GithubEvidence, type StaticProfile } from "./schemas";

export function containsTerm(text: string, term: string) {
  if (!term.trim()) return false;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, "i").test(text);
}
export function validateKeywords(value: unknown, input: GenerationInput) {
  const parsed = keywordsSchema.safeParse(value);
  if (!parsed.success) throw new CvGenerationError("INVALID_KEYWORDS", "The model did not extract valid JD keywords.");
  const keywords = parsed.data.keywords.map((keyword) => keyword.trim());
  if (new Set(keywords.map(canonicalTechnology)).size !== keywords.length || keywords.some((keyword) => !containsTerm(`${input.target_role}\n${input.job_description}`, keyword))) {
    throw new CvGenerationError("INVALID_KEYWORDS", "Extracted keywords must be distinct terms present in the target role or JD.");
  }
  return keywords;
}

function unsupported(reason: GroundingReason): never {
  throw new CvGenerationError("UNSUPPORTED_RESUME", "The generated resume contains claims unsupported by the saved profile or GitHub evidence.", reason);
}
function identity(entry: StaticProfile["past_experience"][number]) {
  return JSON.stringify([entry.company, entry.title, entry.start_date, entry.end_date]);
}
function sameFacts(left: unknown[], right: unknown[]) {
  return JSON.stringify(left.map((row) => JSON.stringify(row)).sort()) === JSON.stringify(right.map((row) => JSON.stringify(row)).sort());
}
function numericClaims(text: string) {
  return (text.match(/\d+(?:[.,]\d+)*(?:\s?(?:%|x\b|ms\b|seconds?\b|minutes?\b|hours?\b|days?\b|weeks?\b|months?\b|years?\b|users?\b|students?\b|requests?\b|commits?\b|projects?\b))?/gi) ?? []).map((value) => value.toLowerCase().replace(/\s/g, ""));
}
const generalResumeWords = new Set(["A", "An", "The", "Accomplished", "Computer", "Software", "Student", "Technical", "Full", "Stack", "Backend", "Frontend", "Web", "UI", "Engineering", "Engineer", "Developer", "Focused", "Aspiring", "Early", "Career", "Junior", "Graduate", "Recent", "Built", "Designed", "Developed", "Implemented", "Delivered", "Created", "Improved", "Maintained", "Automated", "Supported",
  // Generic engineering vocabulary and acronyms. They name no employer, product or
  // credential; specific technologies remain checked against knownTechnologyNames.
  "API", "APIs", "CRUD", "UX", "CI", "CD", "CI/CD", "JSON", "HTTP", "HTTPS", "MVP", "OOP", "Agile", "Scrum", "SaaS", "App", "Apps", "Mobile", "Cloud",
  "Data", "Database", "Dashboard", "Platform", "Open", "Source", "End", "Unit", "Integration", "Testing", "Responsive", "Real", "Time", "Analytics",
  "Machine", "Learning", "Intern", "Internship", "Team", "Project", "Projects"]);
// Check known technologies independently of capitalization and sentence position.
// Other capitals are a proper-name heuristic, not an entailment proof.
function checkNarrative(text: string, source: string, allowed: ReadonlySet<string> = new Set()) {
  if (knownTechnologyNames.some((term) => containsTerm(text, term) && !containsTerm(source, term))) unsupported("unsupported_technology");
  for (const match of text.matchAll(/\b[A-Z][A-Za-z0-9.+#-]*/g)) {
    const term = match[0].replace(/[.!]+$/, "");
    const atSentenceStart = /(?:^|[.!?]\s+)\s*$/.test(text.slice(0, match.index));
    // Ordinary prose begins with a capital; do not require a fixed list of verbs.
    if (atSentenceStart && /^[A-Z][a-z]+$/.test(term)) continue;
    if (!generalResumeWords.has(term) && !allowed.has(term.toLowerCase()) && !containsTerm(source, term)) unsupported("unknown_proper_name");
  }
}
// XYZ formula; the comma before "by implementing" is conventional, not evidence.
const xyzBullet = /^Accomplished .+ as measured by .+?,? by implementing .+[.!]?$/;
function checkClaims(bullets: string[], source: string, allowed: ReadonlySet<string>) {
  const supported = new Set(numericClaims(source));
  for (const bullet of bullets) {
    if (!xyzBullet.test(bullet)) unsupported("bullet_format");
    if (numericClaims(bullet).some((claim) => !supported.has(claim))) unsupported("unsupported_number");
    checkNarrative(bullet, source, allowed);
  }
}

export function validateGroundedResume(value: unknown, input: GenerationInput, keywords: string[], profile: StaticProfile, repos: GithubEvidence[]): AtsResume {
  const parsed = resumeModelSchema.safeParse(value);
  if (!parsed.success) throw new CvGenerationError("INVALID_MODEL_OUTPUT", "The generated resume did not match the ATS JSON contract.");
  const wire = parsed.data;
  // Words of the role title the student chose (e.g. "Associate", "Trainee") are not invented names.
  const roleWords = new Set(input.target_role.toLowerCase().split(/[^a-z0-9+#.]+/).filter(Boolean));
  const resume = atsResumeSchema.parse({ ...wire,
    education: wire.education.map(({ cgpa, ...row }) => cgpa === null ? row : { ...row, cgpa }),
    certifications: wire.certifications.map(({ credential_url, ...row }) => credential_url === null ? row : { ...row, credential_url }),
  });
  if (resume.target_role !== input.target_role || !sameFacts(resume.education, profile.education) || !sameFacts(resume.certifications, profile.certificates)) unsupported("fact_mismatch");
  const profileExperiences = new Map(profile.past_experience.map((entry) => [identity(entry), entry]));
  const experienceKeys = resume.experience.map(identity);
  if (experienceKeys.length !== profile.past_experience.length || new Set(experienceKeys).size !== experienceKeys.length) unsupported("fact_mismatch");
  for (const entry of resume.experience) {
    const source = profileExperiences.get(identity(entry));
    if (!source) unsupported("fact_mismatch");
    checkClaims(entry.bullets, JSON.stringify(source), roleWords);
  }
  const projects = resume.selected_github_projects;
  if (projects.length < Math.min(3, repos.length) || new Set(projects.map((project) => project.url)).size !== projects.length) unsupported("project_selection");
  for (const project of projects) {
    const source = repos.find((repo) => repo.html_url === project.url && repo.name === project.name);
    if (!source) unsupported("project_selection");
    const supportedTech = new Set([...source.languages, ...source.dependency_frameworks].map(canonicalTechnology));
    if (project.technologies.some((tech) => !supportedTech.has(canonicalTechnology(tech)))) unsupported("unsupported_technology");
    checkClaims(project.bullets, `${source.name}\n${source.description}\n${source.readme_content}\n${source.dependency_files.join("\n")}\n${source.manifests.map((file) => `${file.path}\n${file.content}`).join("\n")}\n${source.languages.join(" ")}\n${source.dependency_frameworks.join(" ")}\n${source.commit_count} commits`, roleWords);
  }
  const supportedTech = new Set([...profile.skills, ...repos.flatMap((repo) => [...repo.languages, ...repo.dependency_frameworks])].map(canonicalTechnology));
  const displayedTech = [...Object.values(resume.skills_categorized).flat(), ...projects.flatMap((project) => project.technologies)];
  if (displayedTech.some((tech) => !supportedTech.has(canonicalTechnology(tech)))) unsupported("unsupported_technology");
  const keywordSet = new Set(keywords.map(canonicalTechnology));
  if (resume.matched_keywords.some((keyword) => !keywordSet.has(canonicalTechnology(keyword)) || !supportedTech.has(canonicalTechnology(keyword)))) unsupported("unsupported_technology");
  const sourceText = `${JSON.stringify(profile)}\n${repos.map((repo) => `${repo.name}\n${repo.description}\n${repo.readme_content}\n${repo.languages.join(" ")}\n${repo.dependency_frameworks.join(" ")}\n${repo.commit_count} commits`).join("\n")}`;
  const supportedNumbers = new Set(numericClaims(sourceText));
  if (numericClaims(resume.summary).some((claim) => !supportedNumbers.has(claim))) unsupported("unsupported_number");
  checkNarrative(resume.summary, sourceText, roleWords);
  // The separate skills list is not the only source of evidence. Preserve a
  // literal JD term in its own saved experience, while blocking transfer of an
  // unsupported term from the JD or another experience into this section.
  const missingKeywords=keywords.filter(keyword=>!supportedTech.has(canonicalTechnology(keyword)));
  const narratives=[{text:resume.summary,source:sourceText},
    ...resume.experience.map(entry=>({text:entry.bullets.join("\n"),source:JSON.stringify(profileExperiences.get(identity(entry)))})),
    ...projects.map(project=>{const repo=repos.find(row=>row.html_url===project.url)!;return {text:project.bullets.join("\n"),source:`${repo.name}\n${repo.description}\n${repo.readme_content}\n${repo.dependency_files.join("\n")}\n${repo.manifests.map(file=>`${file.path}\n${file.content}`).join("\n")}\n${repo.languages.join(" ")}\n${repo.dependency_frameworks.join(" ")}\n${repo.commit_count} commits`};}),
  ];
  if(narratives.some(section=>missingKeywords.some(keyword=>containsTerm(section.text,keyword)&&!containsTerm(section.source,keyword))))unsupported("keyword_transfer");
  const displayed = new Set(displayedTech.map(canonicalTechnology));
  const matched = keywords.filter((keyword) => displayed.has(canonicalTechnology(keyword)));
  return { ...resume, matched_keywords: matched, ats_match_score: Math.round(100 * matched.length / keywords.length) };
}
