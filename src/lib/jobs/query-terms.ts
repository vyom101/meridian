/**
 * Turns a free-text role search into AND-ed term groups, each matched by any of
 * its alternatives. Filler words ("jobs", "roles", "in") are dropped so a model
 * or student phrasing such as "SDE intern jobs" still finds "Software
 * Development Engineer Internship". Matching stays literal and explainable.
 */
const stopWords = new Set(["job", "jobs", "role", "roles", "opening", "openings", "position", "positions", "vacancy", "vacancies", "opportunity", "opportunities",
  "hiring", "find", "show", "me", "new", "latest", "any", "some", "for", "in", "at", "a", "an", "the", "and", "or", "of", "with", "near", "based", "please"]);

// Each group is symmetric: any member finds the others.
const synonymGroups: string[][] = [
  ["sde", "swe", "software engineer", "software development engineer", "software developer"],
  ["developer", "engineer", "programmer"],
  ["intern", "internship", "trainee", "apprentice"],
  ["fresher", "freshers", "entry level", "entry-level", "graduate", "new grad", "junior"],
  ["frontend", "front end", "front-end", "ui developer"],
  ["backend", "back end", "back-end"],
  ["fullstack", "full stack", "full-stack"],
  ["ml", "machine learning"],
  ["ai", "artificial intelligence"],
  ["ds", "data science", "data scientist"],
  ["qa", "quality assurance", "test engineer", "sdet"],
  ["devops", "site reliability", "sre"],
  ["js", "javascript"],
  ["ts", "typescript"],
  ["react", "react.js", "reactjs"],
  ["node", "node.js", "nodejs"],
  ["golang", "go"],
  ["postgres", "postgresql"],
  ["k8s", "kubernetes"],
  ["wfh", "remote", "work from home"],
  ["bangalore", "bengaluru"],
  ["bombay", "mumbai"],
  ["gurgaon", "gurugram"],
];
// Cities are matched against a listing's location, so they get their own spellings.
const citySynonyms: string[][] = [
  ["bangalore", "bengaluru"], ["bombay", "mumbai", "navi mumbai", "thane"], ["gurgaon", "gurugram"],
  ["delhi", "new delhi", "ncr", "delhi ncr"], ["noida", "greater noida"], ["madras", "chennai"], ["calcutta", "kolkata"],
  ["poona", "pune"], ["hyderabad", "secunderabad"], ["trivandrum", "thiruvananthapuram"], ["cochin", "kochi"], ["baroda", "vadodara"],
];
/** Every spelling of the requested city ("Bengaluru" also finds "Bangalore"). */
export function locationAlternatives(location: string | undefined): string[] {
  const wanted = (location ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!wanted) return [];
  const group = citySynonyms.find((members) => members.includes(wanted));
  return group ? [...new Set([wanted, ...group])] : [wanted];
}
const groupByMember = new Map(synonymGroups.flatMap((group) => group.map((member) => [member, group] as const)));

export type JobQueryTerm = { alternatives: string[] };

export function jobQueryTerms(query: string | undefined, max = 20): JobQueryTerm[] {
  const words = (query ?? "").toLowerCase().replace(/["'()]/g, " ").split(/\s+/).filter(Boolean);
  const terms: JobQueryTerm[] = [];
  for (let index = 0; index < words.length && terms.length < max; index++) {
    // Prefer a known two-word phrase ("full stack", "machine learning").
    const pair = index + 1 < words.length ? `${words[index]} ${words[index + 1]}` : "";
    const phrase = pair && groupByMember.has(pair) ? pair : words[index];
    if (phrase === pair) index++;
    if (stopWords.has(phrase)) continue;
    terms.push({ alternatives: [...new Set([phrase, ...(groupByMember.get(phrase) ?? [])])] });
  }
  return terms;
}

/** Short alphanumeric terms ("go", "ai", "qa") must match a whole word, not a substring of "Google". */
export const needsWordBoundary = (term: string) => /^[a-z0-9]{1,3}$/.test(term);
