type RateLimitHeaders = Headers | Record<string, unknown> | undefined;

function durationMs(value: string | undefined): number | undefined {
  if (!value || value.length > 80 || !/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(value)) return undefined;
  const units: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  const total = [...value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)].reduce((sum, part) => sum + Number(part[1]) * units[part[2]], 0);
  return Number.isFinite(total) && total <= 7 * 86_400_000 ? total : undefined;
}

/** Provider headers only; never inspect or expose a prompt or rejected draft. */
export function groqRateLimitDelayMs(headers: RateLimitHeaders): number | undefined {
  const read = (key: string) => {
    const value = headers instanceof Headers ? headers.get(key) : headers?.[key];
    return typeof value === "string" ? value.trim() : undefined;
  };
  // Groq's requests headers describe the daily allowance, not requests/minute.
  // An exhausted daily bucket must not inherit the token bucket's short reset.
  if (read("x-ratelimit-remaining-requests") === "0") return durationMs(read("x-ratelimit-reset-requests"));
  const retry = read("retry-after");
  const seconds = retry && /^\d{1,6}(?:\.\d{1,3})?$/.test(retry) ? Number(retry) * 1000 : undefined;
  const tokenReset = durationMs(read("x-ratelimit-reset-tokens"));
  const delays = [seconds, tokenReset].filter((value): value is number => value !== undefined);
  return delays.length ? Math.max(...delays) : undefined;
}
