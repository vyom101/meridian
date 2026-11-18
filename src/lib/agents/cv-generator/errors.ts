/** Anonymous category of a grounding rejection; never contains resume text. */
export type GroundingReason = "fact_mismatch" | "project_selection" | "bullet_format" | "unsupported_number" | "unsupported_technology" | "unknown_proper_name" | "keyword_transfer";

export class CvGenerationError extends Error {
  constructor(public readonly code: string, message: string, public readonly reason?: GroundingReason) {
    super(message);
    this.name = "CvGenerationError";
  }
}

export class GithubApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly status?: number, public readonly retryAfterSeconds?: number) {
    super(message);
    this.name = "GithubApiError";
  }
}
