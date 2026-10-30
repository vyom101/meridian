import type { ImportedProfile, ProfileDraft } from "./schemas";

const key = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
function appendUnique<T>(current: T[], imported: T[], identify: (value: T) => string, limit: number) {
  const seen = new Set(current.map(identify));
  return [...current, ...imported.filter((value) => {
    const id = identify(value);
    if (seen.has(id)) return false;
    seen.add(id); return true;
  })].slice(0, limit);
}
function fillEntries<T>(current: T[], imported: T[], matches: (a: T, b: T) => boolean, fill: (a: T, b: T) => T, limit: number) {
  const rows = [...current];
  for (const item of imported) {
    const found = rows.flatMap((row, index) => matches(row, item) ? [index] : []);
    if (found.length === 1) rows[found[0]] = fill(rows[found[0]], item);
    else if (!found.length && rows.length < limit) rows.push(item);
  }
  return rows;
}
const compatible = (a: string, b: string) => !a.trim() || !b.trim() || key(a) === key(b);

/** Import is a draft operation: existing edits and sharing consent stay intact. */
export function mergeImportedProfile(current: ProfileDraft, imported: ImportedProfile): ProfileDraft {
  return { ...current,
    fullName: current.fullName.trim() ? current.fullName : imported.fullName ?? "",
    collegeName: current.collegeName.trim() ? current.collegeName : imported.collegeName ?? "",
    graduationYear: current.graduationYear ?? imported.graduationYear,
    cgpa: current.cgpa ?? imported.cgpa,
    githubUsername: current.githubUsername || imported.githubUsername,
    linkedinUrl: current.linkedinUrl || imported.linkedinUrl,
    skills: appendUnique(current.skills.filter((item) => item.trim()), imported.skills, key, 150),
    education: fillEntries(current.education, imported.education,
      (a, b) => key(a.institution) === key(b.institution) && compatible(a.degree, b.degree),
      (a, b) => ({ ...a, degree: a.degree.trim() ? a.degree : b.degree, graduation_year: a.graduation_year ?? b.graduation_year, ...(a.cgpa !== undefined || b.cgpa !== undefined ? { cgpa: a.cgpa ?? b.cgpa } : {}) }), 10),
    past_experience: fillEntries(current.past_experience, imported.past_experience,
      (a, b) => key(a.company) === key(b.company) && compatible(a.title, b.title) && compatible(a.start_date, b.start_date),
      (a, b) => ({ ...a, title: a.title.trim() ? a.title : b.title, start_date: a.start_date || b.start_date,
        end_date: a.end_date === "" ? b.end_date : a.end_date, bullets: a.bullets.some((item) => item.trim()) ? a.bullets : b.bullets }), 20),
    certificates: fillEntries(current.certificates, imported.certificates,
      (a, b) => key(a.name) === key(b.name) && compatible(a.issuer, b.issuer),
      (a, b) => ({ ...a, issuer: a.issuer.trim() ? a.issuer : b.issuer, issued_at: a.issued_at || b.issued_at,
        ...(a.credential_url || b.credential_url ? { credential_url: a.credential_url || b.credential_url } : {}) }), 30),
  };
}
