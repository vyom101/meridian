/** Match published identities; no guessed employer relationships or fuzzy cities. */
export const companySuffixPattern = "(?:[\\s,.&]+(?:(?:and\\s+)?(?:incorporated|inc|corporation|corp|company|co|limited|ltd|llc|plc|pvt|private)))+[\\s.]*$";
export function companyNameKey(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(new RegExp(companySuffixPattern, "i"), "").replace(/[^\p{L}\p{N}]/gu, "");
}
export function matchesCompanyName(published: string | null | undefined, requested: string) {
  const key = companyNameKey(requested);
  return !!key && !!published && companyNameKey(published) === key;
}

const cities = [["mumbai", "bombay"], ["bengaluru", "bangalore"], ["gurugram", "gurgaon"], ["chennai", "madras"], ["kolkata", "calcutta"], ["new york", "new york city"]];
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
const region = (value: string) => value.normalize("NFKC").trim().toLowerCase().replace(/^greater\s+/, "").replace(/\s+(?:metropolitan(?:\s+(?:area|region))?|area|region)$/, "").trim();

/** Shared JS/PostgreSQL regexes keep filtering ahead of the database row limit. */
export function locationPatterns(requested: string): string[] {
  return requested.split(/[,;|]/).map(region).filter(Boolean).map((part) => {
    const names = cities.find((aliases) => aliases.includes(part)) ?? [part];
    return `(?:^|[,;|])\\s*(?:greater\\s+)?(?:${names.map(escape).join("|")})(?:\\s+(?:metropolitan(?:\\s+(?:area|region))?|area|region))?\\s*(?:$|[,;|])`;
  });
}
export function matchesLocation(published: string | null | undefined, requested: string) {
  const patterns = locationPatterns(requested);
  return !!published && !!patterns.length && patterns.every((pattern) => new RegExp(pattern, "iu").test(published.normalize("NFKC")));
}
