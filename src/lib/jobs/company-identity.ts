import { getDomain } from "tldts";

/** Match a newly imported source to an employer-authored posting only when its host belongs to the saved employer domain. */
export function companyOwnsApplyHost(url: string, domain: string | null): boolean {
  if (!domain || !/^[a-z0-9.-]+$/i.test(domain)) return false;
  const saved = domain.toLowerCase().replace(/\.$/, "");
  if (!getDomain(saved, { allowPrivateDomains: true })) return false;
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
    return host === saved || host.endsWith(`.${saved}`);
  } catch { return false; }
}
