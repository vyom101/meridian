import type { ScoutFilters } from "./schemas";
import { ScoutError } from "./errors";
import { hasAlumniRequest, normalizeAlumniWording } from "./alumni-language";
export { hasAlumniRequest } from "./alumni-language";

// Lookup aliases only: never use this mapping for authentication or tenant access.
// Institution identity: https://www.sfit.ac.in/ (About SFIT).
const sfit = "St. Francis Institute of Technology";
const institutions = [{ name: sfit, aliases: ["SFIT", sfit, "St Francis Institute of Technology", "St. Francis Institute Of Technology, Borivli", "St Francis Institute of Technology, Borivali", "St. Francis Institute of Technology, Mumbai"] }];
const key = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[.'’(),]/g, " ").replace(/\s+/g, " ").trim();
function institution(value: string) { return institutions.find((entry) => entry.aliases.some((alias) => key(alias) === key(value))); }
export function canonicalAlumniCollege(value: string) { return institution(value)?.name ?? value.trim(); }
export function alumniCollegeAliases(value: string) { return [...new Set((institution(value)?.aliases ?? [value]).map((alias) => alias.trim().toLowerCase()))]; }
export function sameAlumniCollege(left: string, right: string) { return key(canonicalAlumniCollege(left)) === key(canonicalAlumniCollege(right)); }

/** Actor context is not a requested filter. Bind college only for actual alumni searches. */
export function bindAlumniScope(filters: ScoutFilters, query: string, actorCollege: string) {
  if (!hasAlumniRequest(query)) {
    filters.is_alumni = null; filters.college_name = null; filters.use_my_college = false;
    return;
  }
  const ownCollege = /\b(?:my|our)\s+(?:(?:college|university|institute)(?:['’]s)?\s+)?alumni\b|\b(?:my|our)\s+(?:college|university|institute)\b/i.test(normalizeAlumniWording(query));
  const namedCollege = filters.college_name && alumniCollegeAliases(filters.college_name)
    .some((alias) => ` ${key(query).replace(/[^\p{L}\p{N} ]/gu, " ")} `.includes(` ${key(alias)} `));
  if (!ownCollege && filters.is_alumni === false) {
    filters.college_name = null; filters.use_my_college = false;
    return;
  }
  filters.use_my_college = ownCollege || !namedCollege;
  filters.is_alumni = true;
  filters.college_name = canonicalAlumniCollege(filters.use_my_college ? actorCollege : filters.college_name!);
  if (!filters.college_name) throw new ScoutError("SCOUT_INVALID_INTENT", "Save your college in your profile before searching for your alumni.");
}
