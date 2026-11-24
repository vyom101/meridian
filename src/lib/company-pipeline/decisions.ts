/** The decisions a recruiter can record. Saving or applying stays the student's own action. */
export const companyDecisionStages = ["oa_received", "interview_scheduled", "offer_received", "rejected"] as const;
export type CompanyDecisionStage = (typeof companyDecisionStages)[number];
export const companyDecisionLabels: Record<CompanyDecisionStage, string> = {
  oa_received: "sent an assessment", interview_scheduled: "invited you to interview", offer_received: "made you an offer", rejected: "decided not to move forward",
};

/** What the student sees: who decided, what, and the recruiter's note if one was written. */
export function companyDecisionReason(companyName: string, stage: CompanyDecisionStage, note?: string) {
  return `${companyName} ${companyDecisionLabels[stage]}.${note ? ` Note: ${note}` : ""}`;
}

/** Reads a saved reason back: the decision and note, if the company wrote it. */
export function parseCompanyDecision(reason: string | null | undefined, companyName: string, stage: string | null): { note: string | null } | null {
  if (!reason || !stage || !(stage in companyDecisionLabels)) return null;
  const prefix = `${companyName} ${companyDecisionLabels[stage as CompanyDecisionStage]}.`;
  if (!reason.startsWith(prefix)) return null;
  const rest = reason.slice(prefix.length).trim();
  return { note: rest.startsWith("Note: ") ? rest.slice(6) : null };
}
