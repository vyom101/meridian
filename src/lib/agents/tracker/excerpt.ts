/**
 * The part of an email the classifier actually needs. Recruitment signals sit
 * near the top of a message; quoted reply history, signatures and long footers
 * only spend AI tokens (and on free tiers, the per-minute limit). Every
 * excerpt is a substring of the normalised original, so evidence quoted from
 * it still verifies against the full message.
 */
export const CLASSIFIER_BODY_LIMIT = 4_000;
const historyMarkers = [/^\s*On .{4,200}wrote:\s*$/im, /^\s*-{2,}\s*Original Message\s*-{2,}/im, /^\s*From:\s.+\n\s*(?:Sent|Date):\s/im];

export function classifierExcerpt(body: string, limit = CLASSIFIER_BODY_LIMIT) {
  let text = body;
  for (const marker of historyMarkers) { const at = text.search(marker); if (at > 0) text = text.slice(0, at); }
  text = text.split("\n").filter((line) => !/^\s*>/.test(line)).join("\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return text.length > limit ? text.slice(0, limit) : text;
}

// Deliberately broad: a miss costs a tracked stage, a false hit costs one AI call.
const recruitmentSignal = /\b(?:appl(?:y|ied|ication|icant)s?|candida(?:te|cy)|interview|assessment|hackerrank|hackerearth|mettl|unstop|codility|codesignal|imocha|amcat|aptitude|coding (?:test|round|challenge)|online test|take[- ]?home|assignment|offer|selected|selection|congratulations|shortlist(?:ed)?|unfortunately|not moving forward|regret|recruit(?:er|ment|ing)?|hiring|talent|placement|campus|drive|intern(?:ship)?|position|role|job|career|resume|cv|onboarding|joining|calendly|google meet|zoom)\b/i;
export function mayBeRecruitment(message: { subject: string; from: string; body: string }) {
  return recruitmentSignal.test(`${message.subject}\n${message.from}\n${classifierExcerpt(message.body)}`);
}
