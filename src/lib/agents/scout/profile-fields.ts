import { sameAlumniCollege } from "./college";
import { validateAlumniCandidates, type AlumniCandidate } from "./alumni";
import { canonicalLinkedinUrl, titleSupportsSeniority } from "./evidence";
import { senioritySchema, type ScoutFilters, type ScoutSource } from "./schemas";

const tidy = (s: string) => s.trim().replace(/[.;,]+$/, "").trim();
export function professionalHeadline(source: ScoutSource) {
  return senioritySchema.options.some((level) => titleSupportsSeniority(source.title, level))
    && !/\b(?:student|aspiring|undergraduate|professor|committee|association)\b/i.test(source.title);
}
export function publishedEmployment(source: ScoutSource) {
  const heading = source.title.match(/^(.{2,150}?)\s+[-–—]\s+(.+)$/u);
  if (!heading) return null;
  const full_name = heading[1].trim();
  for (const raw of [heading[2], source.content].flatMap((part) => part.split(/[\n·|]|\.\s+(?=(?:Education|Location):)/))) {
    const value = raw.trim().replace(/\s+[-–—]\s+LinkedIn\s*$/i, "");
    const line = value.startsWith(`${full_name} - `) ? value.slice(full_name.length + 3) : value;
    const employment = line.match(/^(.{2,150}?)\s+(?:at|@)\s+(.{2,150}?)$/i);
    if (!employment || /\.\.\.|…/.test(line)) continue;
    const job_title = tidy(employment[1]), company_name = tidy(employment[2]);
    const seniority_level = senioritySchema.options.find((level) => titleSupportsSeniority(job_title, level));
    if (seniority_level) return { full_name, job_title, company_name, seniority_level };
  }
  return null;
}
export function publishedLocation(source: ScoutSource) {
  const value = source.content.match(/\bLocation:\s*([^·|\n]+)/i)?.[1];
  return value ? tidy(value) : null;
}
/** Parse labelled fields, then apply the same evidence validator as AI output. */
export function parsePublishedAlumni(sources: ScoutSource[], filters: ScoutFilters): AlumniCandidate[] {
  const people: AlumniCandidate[] = [];
  for (const source of sources) {
    let linkedin_url: string;
    try { linkedin_url = canonicalLinkedinUrl(source.url); } catch { continue; }
    const employment = publishedEmployment(source);
    const school = source.content.match(/\bEducation\s*[:.]\s*(.+?)(?:[·|\n]|\.\s+Location:|$)/i)?.[1];
    if (!employment || !school || !filters.college_name || !sameAlumniCollege(tidy(school), filters.college_name)) continue;
    people.push(...validateAlumniCandidates({ candidates: [{ ...employment, linkedin_url, college_name: tidy(school), location: publishedLocation(source), evidence: [{ source_url: source.url, quote: source.content.slice(0, 1500) }] }] }, [source], filters));
  }
  return people;
}
