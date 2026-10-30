export class CvGenerationError extends Error {
  constructor(public readonly code: string, message: string) {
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
