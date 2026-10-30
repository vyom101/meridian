import { z } from "zod";
import { DashboardError } from "../dashboard/read-model";
import { publicSourceUrlSchema, workspaceProfileSchema, type WorkspaceActor } from "../workspace/schemas";
import { importModelSchema, importRequestSchema, type ImportResult } from "./schemas";

const normalize = (text: string) => text.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim().toLowerCase();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Keep source facts verbatim; only dates/URLs receive deterministic formatting. */
export function normalizeImportedProfile(text: string, value: unknown): ImportResult {
  const parsed = importModelSchema.safeParse(value);
  if (!parsed.success) throw new DashboardError("IMPORT_INVALID_OUTPUT", "The CV could not be reliably interpreted. Try a simpler copy or enter your details manually.", 502);
  const raw = parsed.data;
  const source = normalize(text);
  const warnings = new Set<string>();
  function fact(value: string | null, label: string) {
    if (value === null) return null;
    if (new RegExp(`(^|[^a-z0-9])${escape(normalize(value))}(?=$|[^a-z0-9])`, "i").test(source)) return value;
    warnings.add(`${label} could not be confirmed in the CV and was left out.`);
    return null;
  }
  function educationYear(row: typeof raw.education[number]) {
    if (row.graduation_year === null) return null;
    const quote = row.graduation_year_evidence ? normalize(row.graduation_year_evidence) : "";
    if (quote && source.includes(quote) && quote.includes(normalize(row.institution))
      && (!row.degree || quote.includes(normalize(row.degree))) && new RegExp(`\\b${row.graduation_year}\\b`).test(quote)
      && !/\b(experience|employment|skills|certifications?|internships?)\b/.test(quote)
      && !raw.past_experience.some((item) => quote.includes(normalize(item.company)))) return row.graduation_year;
    warnings.add("Check graduation years; a year without evidence in its education entry was left blank.");
    return null;
  }
  function grade(value: number | null) {
    if (value === null) return undefined;
    for (const match of text.matchAll(/\b(?:cgpa|gpa|cpi)\s*[:=\-]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:\/|out of)\s*(\d{1,2}(?:\.0+)?)\b/gi)) {
      if (Number(match[1]) === value && Number(match[2]) === 10 && Math.abs(Math.round(value * 100) - value * 100) < 0.000001) return value;
    }
    warnings.add("CGPA was left blank unless the CV explicitly showed a scale of 10. Percentages and other GPA scales are not converted.");
    return undefined;
  }
  function month(value: string | null) {
    if (!value || !fact(value, "A date")) return "";
    const input = normalize(value);
    const iso = input.match(/\b((?:19|20)\d{2})-(0[1-9]|1[0-2])(?:-\d{2})?\b/);
    if (iso) return `${iso[1]}-${iso[2]}`;
    const numeric = input.match(/^(0?[1-9]|1[0-2])\s*[/.]\s*((?:19|20)\d{2})$/);
    if (numeric) return `${numeric[2]}-${numeric[1].padStart(2, "0")}`;
    const named = input.match(/\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\.?\s+((?:19|20)\d{2})\b/);
    if (named) return `${named[2]}-${String(months.indexOf(named[1].slice(0, 3)) + 1).padStart(2, "0")}`;
    warnings.add("Some dates need a month. Check the blank date fields; no month was guessed.");
    return "";
  }
  let githubUsername: string | null = null;
  if (raw.githubUsername && workspaceProfileSchema.shape.githubUsername.safeParse(raw.githubUsername).success) {
    const candidate = escape(raw.githubUsername);
    if (new RegExp(`(?:https?:\\/\\/)?(?:www\\.)?github\\.com\\/${candidate}\\/?(?=$|[\\s?#])`, "i").test(text) || new RegExp(`\\bgithub\\s*:\\s*${candidate}(?=$|\\s)`, "i").test(text)) githubUsername = raw.githubUsername;
    else warnings.add("The GitHub profile could not be confirmed and was left blank.");
  }
  let linkedinUrl: string | null = null;
  if (raw.linkedinUrl && workspaceProfileSchema.shape.linkedinUrl.safeParse(raw.linkedinUrl).success) {
    const url = new URL(raw.linkedinUrl);
    const canonical = `linkedin.com${url.pathname.replace(/\/$/, "")}`;
    if (new RegExp(`${escape(canonical.toLowerCase())}\\/?(?=$|[\\s?#),;])`).test(source.replace(/www\./g, ""))) linkedinUrl = `https://www.${canonical}`;
    else warnings.add("The LinkedIn profile could not be confirmed and was left blank.");
  }
  const education = raw.education.flatMap((row) => {
    const institution = fact(row.institution, "An institution");
    if (!institution) return [];
    const graduation_year = educationYear(row);
    if (graduation_year === null || row.degree === null) warnings.add("Complete any missing education degree and graduation-year fields before saving.");
    const cgpa = grade(row.cgpa);
    return [{ institution, degree: fact(row.degree, "A degree") ?? "", graduation_year, ...(cgpa === undefined ? {} : { cgpa }) }];
  });
  const past_experience = raw.past_experience.flatMap((row) => {
    const company = fact(row.company, "An organization");
    if (!company) return [];
    const start_date = month(row.start_date);
    const current = row.is_current && !!row.end_date && /^(present|current|ongoing|till date|to date)$/i.test(row.end_date.trim()) && !!fact(row.end_date, "A current-role end date");
    const end_date = current ? null : month(row.end_date);
    if (!start_date || end_date === "") warnings.add("Complete missing experience dates, or explicitly mark a role as current, before saving.");
    return [{ company, title: fact(row.title, "A role") ?? "", start_date, end_date,
      bullets: row.bullets.flatMap((item) => { const supported = fact(item, "An experience bullet"); return supported ? [supported] : []; }) }];
  });
  const certificates = raw.certificates.flatMap((row) => {
    const name = fact(row.name, "A certificate");
    if (!name) return [];
    const issuer = fact(row.issuer, "A certificate issuer") ?? "";
    const issued_at = month(row.issued_at);
    if (!issuer || !issued_at) warnings.add("Complete missing certificate issuers and issue dates before saving, or remove an entry you do not need.");
    const url = row.credential_url;
    const credential_url = url && publicSourceUrlSchema.safeParse(url).success && source.includes(normalize(url)) ? url : undefined;
    return [{ name, issuer, issued_at, ...(credential_url ? { credential_url } : {}) }];
  });
  const skills = [...new Map(raw.skills.flatMap((item) => { const supported = fact(item, "A skill"); return supported ? [[normalize(supported), supported] as const] : []; })).values()];
  const collegeName = fact(raw.collegeName, "The college");
  const graduationYear = raw.graduationYear !== null && !!collegeName && education.some((row) => normalize(row.institution) === normalize(collegeName) && row.graduation_year === raw.graduationYear) ? raw.graduationYear : null;
  if (raw.graduationYear !== null && graduationYear === null) warnings.add("The main graduation year could not be matched to the college's education entry. Check it before saving.");
  const draft = { fullName: fact(raw.fullName, "The name"), collegeName, graduationYear, cgpa: grade(raw.cgpa) ?? null,
    githubUsername, linkedinUrl, skills, education, past_experience, certificates };
  if (!education.length) warnings.add("Add your education manually; no complete institution entry was found.");
  return { draft, warnings: [...warnings] };
}

export function createProfileImportService({ model, reserve }: { model: { extract(text: string): Promise<unknown> }; reserve(studentId: string): Promise<void> }) {
  return { async import(actor: WorkspaceActor, value: unknown): Promise<ImportResult> {
    if (actor.role !== "student") throw new DashboardError("IMPORT_FORBIDDEN", "Only a signed-in student can import their CV.", 403);
    const input = importRequestSchema.safeParse(value);
    if (!input.success || !z.uuid().safeParse(actor.userId).success) throw new DashboardError("IMPORT_INVALID", "Use readable CV text of 80–10,000 characters and approve AI processing before importing.", 400);
    await reserve(actor.userId);
    let output: unknown;
    try { output = await model.extract(input.data.text); }
    catch { throw new DashboardError("IMPORT_UNAVAILABLE", "CV import could not finish. The free AI service may be busy; wait a minute and retry, or enter your details manually.", 503); }
    return normalizeImportedProfile(input.data.text, output);
  } };
}
