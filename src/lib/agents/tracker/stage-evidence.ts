import type { StageUpdate } from "./schemas";

/**
 * Wording checks shared by the first-pass tracker, the AI review and "find applications in
 * your inbox". A quotation must contain stage wording AND, for the review paths, show that the
 * email addresses this student. Progress ("selected for the interview", "shortlisted for the
 * next round") is never an offer; only a final selection or an offer is.
 */
const progress = "(?! for (?:the |our |a |an )?(?:next|further|first|second|third|final|technical|hr|managerial|interview|interviews|round|rounds|assessment|test|screening|discussion|process|stage|shortlist|group)\\b)";
export const offerEvidence = new RegExp(String.raw`\b(?:offer (?:letter|of (?:employment|appointment|internship))|(?:appointment|joining|internship|selection) letter|letter of (?:intent|appointment)|pleased to offer|(?:happy|delighted|glad|excited|thrilled|pleased) to (?:extend|offer)|(?:extend|extending) (?:you )?(?:an? )?(?:job |formal )?offer|job offer|offer you|offer (?:will|shall) be (?:shared|sent)|final selection|selection (?:confirmation|result)|selected you|(?:been|are|were|is|you['’]re) (?:\w+ )?selected${progress}|selected for (?:the )?(?:role|position|internship|job|post|profile))\b`, "i");
export const interviewEvidence = /\b(interview|calendly|google meet|zoom|microsoft teams|scheduling|shortlisted|next round|(?:technical|hr|managerial|final) round|selected for (?:the )?(?:next|further|first|second|technical|hr|managerial) (?:round|stage))\b/i;
export const assessmentEvidence = /\b(assessment|hackerrank|hackerearth|mettl|unstop|codility|codesignal|imocha|amcat|take[- ]home|assignment|coding (?:test|challenge|round)|online test|aptitude test)\b/i;
/** The email speaks to this student about their own candidacy, not to a list of people. */
export const personalEvidence = /\b(your (?:application|assessment|interview|offer|candidacy|selection|profile)|(?<!\bif )you (?:have been|are (?:invited|selected|shortlisted)|were|(?:have |['’]ve )?(?:cleared|qualified|passed))|you['’]re (?:selected|shortlisted)|(?<!\bif )you['’]ve (?:been|cleared|qualified)|thank you for applying|we (?:would like to )?invite you|(?:offer|selected|shortlisted) you|(?:pleased|happy|glad|delighted) to (?:inform|offer|extend)|congratulations[!,.:\s–-]*(?:on your|you))\b/i;
export const sharedStages: Pick<Record<StageUpdate["new_stage"], RegExp>, "oa_received" | "interview_scheduled" | "offer_received"> = {
  oa_received: assessmentEvidence, interview_scheduled: interviewEvidence, offer_received: offerEvidence,
};
