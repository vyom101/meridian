import { scoutFiltersSchema, type ScoutFilters } from "./schemas";
import { matchesLocation } from "./filter-matching";
import { alumniNounPattern } from "./alumni-language";

// This is only a zero-inference shortcut, never the set of supported locations.
// Unknown or qualified place names retain the full intent model.
const simpleCities = ["Mumbai", "Bengaluru", "Gurugram", "Chennai", "Kolkata", "Delhi", "New Delhi", "Pune", "Hyderabad", "Noida", "Ahmedabad", "Thane", "Navi Mumbai", "London", "New York", "San Francisco", "Seattle", "Boston", "Toronto", "Singapore", "Dubai", "Berlin", "Paris", "Sydney", "Melbourne", "Tokyo", "Dublin"];
const requestPrefix = /^(?:(?:please\s+)?(?:find|show|list|get|search\s+for|look\s+for)\s+)?(?:(?:me|all|the)\s+)?(?:(?:my|our)(?:\s+college(?:['’]s)?)?\s+)?/.source;
const requestSuffix = /(?:\s+from\s+(?:my|our)\s+college)?\s+(?:(?:are)\s+)?(?:(?:currently\s+)?(?:working|employed|based|living|located)\s+)?(.+)$/.source;
const simpleRequest = new RegExp(requestPrefix + alumniNounPattern + requestSuffix, "i");

/** Only unambiguous employer/city requests bypass inference; richer language retains the model. */
const sectorWords = /^(?:start-?ups?|banks?|banking|nbfcs?|fin-?techs?|ed-?techs?|health-?techs?|insurance|consulting|consultancies|mncs?|(?:it|tech|software|product|service|services|consulting|insurance|fin-?tech|ed-?tech|e-?commerce|manufacturing|pharma|automotive) (?:companies|firms|startups))$/i;
export function parseSimpleAlumniFilters(value: string): ScoutFilters | null {
  const query = value.trim().replace(/[.!?]+$/, "").replace(/\s+(?:please|thanks|thank\s+you)$/i, "");
  if (/\b(?:or|and|not|except|excluding|without|with|whose|who|where|if|please|share|include|return|only|sorted|graduated|graduation|since|after|before|during|skills?|headquarters?|headquartered|companies|organizations?|startups?|firms?|senior|vp)\b/i.test(query)) return null;
  if (/\b(?:at|for|in)$/i.test(query)) return null;
  const request = query.match(simpleRequest);
  if (!request) return null;
  const employerFirst = request[1].match(/^(?:at|for)\s+(.+?)(?:\s+in\s+(.+))?$/i);
  const cityFirst = request[1].match(/^in\s+(.+?)(?:\s+(?:at|for)\s+(.+))?$/i);
  if (!employerFirst && !cityFirst) return null;
  const company = (employerFirst?.[1] ?? cityFirst?.[2])?.trim() || null;
  const city = (employerFirst?.[2] ?? cityFirst?.[1])?.trim() || null;
  if (city && (/[,;|]/.test(city) || !simpleCities.some((known) => matchesLocation(city, known)))) return null;
  if ([company, city].some((part) => part !== null && !/^[\p{L}\p{N}][\p{L}\p{N}\s.,&'’()/-]{0,199}$/u.test(part))) return null;
  // "at startups" or "at banks" names a kind of employer, not one company called "banks".
  const sector = company && sectorWords.test(company) ? company : null;
  return scoutFiltersSchema.parse({ company_name: sector ? null : company, company_location: null, headcount_range: null, work_policy: null, industry: sector,
    seniority_level: null, is_alumni: true, college_name: null, person_location: city, use_my_college: true });
}
