import { z } from "zod";

/**
 * What a student wants next, in their own terms. Soft preferences (cities,
 * work style, kinds of role) rank and explain matches; dealbreakers set a role
 * aside, always with the reason shown, so nothing disappears silently.
 */
export const workPolicySchema = z.enum(["remote", "hybrid", "onsite"]);
const term = z.string().trim().min(1).max(80);
const terms = (max: number) => z.array(term).max(max).transform((values) => [...new Map(values.map((value) => [value.toLowerCase(), value])).values()]);

export const careerPreferencesSchema = z.strictObject({
  /** Cities the student wants to work in. "Remote" is handled by workPolicies. */
  locations: terms(8),
  /** Acceptable ways of working; empty means any. */
  workPolicies: z.array(workPolicySchema).max(3).transform((values) => [...new Set(values)]),
  /** Kinds of role they are aiming for, e.g. "Backend", "Data analyst". */
  roles: terms(8),
  /** Words that rule a role out when they appear in its title or description, e.g. "sales", "service bond". */
  avoidKeywords: terms(12),
  /** Companies the student does not want to see. */
  avoidCompanies: terms(12),
});
export type CareerPreferences = z.infer<typeof careerPreferencesSchema>;
export const emptyPreferences = (): CareerPreferences => ({ locations: [], workPolicies: [], roles: [], avoidKeywords: [], avoidCompanies: [] });
export const hasPreferences = (value: CareerPreferences | null | undefined): value is CareerPreferences =>
  !!value && (value.locations.length + value.workPolicies.length + value.roles.length + value.avoidKeywords.length + value.avoidCompanies.length) > 0;

/** A change the assistant understood from plain words. Every field is present so structured output stays strict. */
const list = z.array(z.string().trim().min(1).max(80)).max(12);
export const preferencePatchSchema = z.strictObject({
  add_locations: list, remove_locations: list,
  work_policies: z.array(workPolicySchema).max(3).nullable(),
  add_roles: list, remove_roles: list,
  add_avoid_keywords: list, remove_avoid_keywords: list,
  add_avoid_companies: list, remove_avoid_companies: list,
});
export type PreferencePatch = z.infer<typeof preferencePatchSchema>;

const without = (values: string[], removed: string[]) => values.filter((value) => !removed.some((item) => item.toLowerCase() === value.toLowerCase()));
export function applyPreferencePatch(current: CareerPreferences, patch: PreferencePatch): CareerPreferences {
  return careerPreferencesSchema.parse({
    locations: [...without(current.locations, patch.remove_locations), ...patch.add_locations].slice(-8),
    workPolicies: patch.work_policies ?? current.workPolicies,
    roles: [...without(current.roles, patch.remove_roles), ...patch.add_roles].slice(-8),
    avoidKeywords: [...without(current.avoidKeywords, patch.remove_avoid_keywords), ...patch.add_avoid_keywords].slice(-12),
    avoidCompanies: [...without(current.avoidCompanies, patch.remove_avoid_companies), ...patch.add_avoid_companies].slice(-12),
  });
}

export const workPolicyLabel = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" } as const;
/** One readable line per category, for confirmations and the preferences panel. */
export function describePreferences(value: CareerPreferences): string[] {
  const lines: string[] = [];
  if (value.locations.length) lines.push(`Cities: ${value.locations.join(", ")}`);
  if (value.workPolicies.length) lines.push(`Work style: ${value.workPolicies.map((policy) => workPolicyLabel[policy]).join(" or ")}`);
  if (value.roles.length) lines.push(`Looking for: ${value.roles.join(", ")}`);
  if (value.avoidKeywords.length) lines.push(`Dealbreakers: ${value.avoidKeywords.join(", ")}`);
  if (value.avoidCompanies.length) lines.push(`Not interested in: ${value.avoidCompanies.join(", ")}`);
  return lines;
}

/** True when the text is the student stating what they want, rather than asking for records. */
export function isPreferenceStatement(text: string) {
  // First-person or explicitly standing wording only: "only hybrid" after a search
  // is a filter on those results, not a lasting preference.
  return /(?:\bi (?:prefer|want|only want|would like|would prefer|don'?t want|do not want|am not interested|hate|never want|am (?:fine|ok|okay) with|am open to)\b|\bi'?m (?:not interested|fine with|ok with|okay with|open to|looking for)\b|\bmy (?:preferences?|dealbreakers?)\b|\bdealbreakers?\b|\bfrom now on\b|\bnever show me\b|\bremember (?:that )?i\b|\b(?:remove|forget|clear) (?:my )?(?:preferences?|dealbreakers?)\b|\b(?:set|update|change) my preferences?\b)/i.test(text)
    && !/\?\s*$/.test(text.trim());
}
