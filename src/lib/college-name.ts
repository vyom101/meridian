import { canonicalAlumniCollege } from "./agents/scout/college";

/**
 * One stored spelling per college. Placement-officer visibility compares
 * college names exactly, so "  st. francis ... " or "SFIT" typed by a student
 * must be saved as the same official name the officer was invited with.
 * Only curated aliases are mapped; anything else is kept, with whitespace tidied.
 */
export function normalizeCollegeName(value: string): string {
  const tidy = value.normalize("NFKC").replace(/\s+/g, " ").trim();
  return canonicalAlumniCollege(tidy);
}
