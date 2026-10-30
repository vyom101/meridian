/** Published values stay literal; a request is an inclusive interval, not a label. */
export function parseHeadcount(value: string | null | undefined): { min: number; max: number } | null {
  const match = value?.match(/^([1-9]\d{0,5})(?:-([1-9]\d{0,5})|(\+))?$/);
  if (!match) return null;
  const min = Number(match[1]), max = match[3] ? Infinity : Number(match[2] ?? match[1]);
  return min <= max ? { min, max } : null;
}

export function headcountWithin(actual: string | null | undefined, requested: string) {
  const size = parseHeadcount(actual), target = parseHeadcount(requested);
  return !!size && !!target && size.min >= target.min && size.max <= target.max;
}

/** A year, salary, customer count or departmental team cannot supply staff size. */
export function supportsHeadcountEvidence(text: string, actual: string | null | undefined) {
  const expected = parseHeadcount(actual);
  if (!expected) return false;
  const context = text.replace(/\s+/g, " ");
  const number = "[1-9]\\d{0,5}(?:\\s*[-–—]\\s*[1-9]\\d{0,5}|\\s*\\+)?";
  const patterns = [
    new RegExp(`\\b(?:company\\s+(?:size|headcount)|headcount|team\\s+size|total\\s+(?:employees|staff)|employees|staff)\\s*[:=-]?\\s*(${number})(?![\\d+–—-]|[.,/]\\d|\\s+\\d)`, "gi"),
    new RegExp(`(?<![\\w.,+–—-])(${number})\\s+(?:full[ -]time\\s+)?(?:employees|staff|people|team members)\\b`, "gi"),
  ];
  return patterns.some((pattern) => [...context.matchAll(pattern)].some((match) => {
    const size = parseHeadcount(match[1].replace(/\s/g, "").replace(/[–—]/g, "-"));
    if (!size || size.min !== expected.min || size.max !== expected.max) return false;
    const before = context.slice(Math.max(0, match.index - 90), match.index).split(/[.!?]/).at(-1) ?? "";
    const after = context.slice(match.index + match[0].length, match.index + match[0].length + 60).split(/[.!?]/)[0];
    return !/(?:\b(?:over|under|about|around|approximately|nearly|at least|at most|more than|less than)\s*|[~<>]\s*)$/i.test(before)
      && !/\b(?:department|(?:engineering|sales|marketing|support|product|operations|design|management|recruitment)\s+team)\b/i.test(before)
      && !/\b(?:department|(?:engineering|sales|marketing|support|product|operations|design|management|recruitment)\s+team)\b/i.test(after)
      && !(/^team\s+size/i.test(match[0]) && /\b(?:engineering|sales|marketing|support|product|operations|design|management|recruitment)\s*$/i.test(before))
      && !/\b(?:view|see|show)\s+all\s*$/i.test(before)
      && !(/^[1-9]/.test(match[0]) && /\d[\s,./]+$/.test(before))
      && !/\bon\s+LinkedIn\b|\b(?:employee|people|member)\s+profiles\b/i.test(after);
  }));
}
