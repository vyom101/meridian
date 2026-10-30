/** Only a configured HTTPS origin or a loopback development origin is trusted. */
export function configuredOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
    return url.origin;
  } catch { return null; }
}

export function isSameAppOrigin(request: Request, { allowOriginlessSameOriginFetch = false } = {}): boolean {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite === "cross-site") return false;
  // APP_URL stays authoritative when Next/proxies reconstruct an internal URL.
  // The fallback preserves isolated tests and unconfigured development previews.
  // Never derive trust from Host, Forwarded or X-Forwarded-* headers.
  const expected = process.env.APP_URL === undefined
    ? configuredOrigin(new URL(request.url).origin)
    : configuredOrigin(process.env.APP_URL);
  if (!expected) return false;
  const origin = request.headers.get("origin");
  return origin === expected || (allowOriginlessSameOriginFetch && origin === null && fetchSite === "same-origin");
}
