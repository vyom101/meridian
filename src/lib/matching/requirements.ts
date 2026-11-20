import type { ExtractedRequirements, JobRequirement, MatchingJob } from "./types";

/** Conservative literal extraction: unsupported phrasing remains reviewable. */
export function extractRequirements(job: MatchingJob): ExtractedRequirements {
  const requirements: JobRequirement[] = [];
  const warnings: string[] = [];
  const clauses = job.description.split(/\r?\n|;|(?<=[.!?])\s+(?=[A-Z])/).map((part) => part.trim()).filter(Boolean);
  let preferredSection = false;
  for (const quote of clauses) {
    if (/^(?:preferred|optional|nice[- ]to[- ]have|bonus)(?:\s+(?:qualifications?|requirements?|skills?|experience))?\s*:?$/i.test(quote)) preferredSection = true;
    else if (/^(?:required|minimum|basic|essential)(?:\s+(?:qualifications?|requirements?|skills?|experience))?\s*:?$/i.test(quote)) preferredSection = false;
    else if (/^[\w ]{1,70}:$/.test(quote)) preferredSection = false;
    const mandatory = !preferredSection && !/\b(preferred|preferable|optional|nice[- ]to[- ]have|bonus|ideally|a plus|desirable)\b/i.test(quote);
    // An upper bound alone cannot establish a minimum.
    const experience = /(?<![\w.])(\d+(?:\.\d+)?)\s*(?:(?:[-–—]|to)\s*\d+(?:\.\d+)?)?\+?\s*(years?|yrs?|months?|mos?)\s+(?:of\s+)?(?:(?:relevant|professional|commercial|industry|work|software(?:\s+development)?|engineering|hands[- ]on)\s+)*experience\b/gi;
    for (const found of quote.matchAll(experience)) {
      const before = quote.slice(0, found.index);
      if (/\b(up to|at most|maximum|less than|under)\s*$/i.test(before)) {
        warnings.push(`Experience upper bound requires review: ${quote}`);
        continue;
      }
      // Alternative ways to qualify cannot safely become standalone requirements.
      if (/\b(?:or equivalent|or a[n]?\b|or equivalent experience)\b/i.test(quote)) {
        warnings.push(`Alternative experience criteria require review: ${quote}`);
        continue;
      }
      const number = Number(found[1]);
      if (number <= 80) requirements.push({ kind: "experience", minMonths: Math.ceil(number * (/^(year|yr)/i.test(found[2]) ? 12 : 1)), quote, mandatory });
    }
    const years = String.raw`(?:19|20)\d{2}(?:\s*(?:[-–—]|to|or|and|,|\/)\s*(?:19|20)\d{2})*`;
    const graduation = new RegExp(String.raw`(?:\bgraduat(?:ing|ion(?:\s+year)?|es?)\s*(?:in|of|year|:|between)?\s*(${years})|\bbatch\s*(?:of|:)?\s*(${years})|\b(${years})\s+(?:graduates?|graduating|batch)\b)`, "gi");
    for (const found of quote.matchAll(graduation)) {
      const value = found[1] ?? found[2] ?? found[3];
      // "Before/after" qualifiers and inequalities need richer interpretation.
      if (/\b(before|after|by|from|onwards|earlier|later)\b|[<>]/i.test(quote)) {
        warnings.push(`Graduation criteria require review: ${quote}`);
        continue;
      }
      const accepted = [...value.matchAll(/(?:19|20)\d{2}/g)].map((item) => Number(item[0]));
      let invalidRange = false;
      const rangePattern = /\bbetween\b/i.test(quote)
        ? /((?:19|20)\d{2})\s*(?:[-–—]|to|and)\s*((?:19|20)\d{2})/gi
        : /((?:19|20)\d{2})\s*(?:[-–—]|to)\s*((?:19|20)\d{2})/gi;
      for (const range of value.matchAll(rangePattern)) {
        const start = Number(range[1]), end = Number(range[2]);
        if (end < start || end - start > 20) { invalidRange = true; break; }
        accepted.push(...Array.from({ length: end - start + 1 }, (_, index) => start + index));
      }
      if (invalidRange) { warnings.push(`Graduation range requires review: ${quote}`); continue; }
      requirements.push({ kind: "graduation", years: [...new Set(accepted)].sort((a, b) => a - b), quote, mandatory });
    }
  }
  const requiredExperience = requirements.filter((entry) => entry.kind === "experience" && entry.mandatory);
  // PhD and postdoc roles need a degree a student doesn't have yet, so they count as experienced.
  const senior = /\b(senior|sr\.?|staff|principal|lead|manager|director|head|vp|chief|ph\.?\s?d|doctoral|post-?doc(?:toral)?)\b/i.test(job.title)
    || requiredExperience.some((entry) => entry.kind === "experience" && entry.minMonths > 24);
  const level = senior ? "experienced" : /\b(intern(?:ship)?|co[- ]?op)\b/i.test(job.title) ? "internship"
    : /\b(junior|jr\.?|entry[- ]level|graduate|new grad|fresher)\b/i.test(job.title)
      || requiredExperience.length > 0 ? "entry_level" : "unknown";
  return { level, requirements, warnings };
}
