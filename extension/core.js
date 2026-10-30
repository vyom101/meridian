/** @param {string} value */
export function normalizeCaptureUrl(value) {
  const url = new URL(value);
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.port || !host.includes(".") || host.includes(":")
    || /^\d+(?:\.\d+){3}$/.test(host) || !/^[a-z0-9.-]+$/.test(host)
    || ["localhost", "local", "localdomain", "internal", "lan", "home", "corp", "test", "invalid", "onion", "linkedin.com"].some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) {
    throw new Error("Open a public HTTPS employer or ATS job page. LinkedIn and private pages are unsupported.");
  }
  url.hostname = host; url.search = ""; url.hash = "";
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  if (["jobs.lever.co", "jobs.eu.lever.co"].includes(host)) url.pathname = url.pathname.replace(/\/(?:thanks|apply|application|confirmation)$/, "");
  if (host === "jobs.ashbyhq.com") url.pathname = url.pathname.replace(/\/(?:application|confirmation|thank-you)$/, "");
  return url.toString().replace(/\/$/, "");
}
/** @param {string} value */
export function providerForUrl(value) {
  const host = new URL(normalizeCaptureUrl(value)).hostname;
  if (["boards.greenhouse.io", "job-boards.greenhouse.io", "boards.eu.greenhouse.io", "job-boards.eu.greenhouse.io"].includes(host)) return "greenhouse";
  if (["jobs.lever.co", "jobs.eu.lever.co"].includes(host)) return "lever";
  if (host === "jobs.ashbyhq.com") return "ashby";
  return "manual";
}
/** @param {string[]} evidence */
export function detectConfirmation(evidence) {
  return evidence.some((text) => !/\b(?:not submitted|not received|failed|could not|will be submitted|before submitting)\b/i.test(text)
    && /\b(?:application (?:has been |was )?(?:successfully )?(?:submitted|received)|thank you for (?:applying|your application)|thanks for applying)\b/i.test(text));
}
/**
 * @param {{captureId: string, sourceUrl: string, companyName: string, title: string, description?: string, confirmedByPage?: boolean}} draft
 * @param {boolean} reviewed
 */
export function buildCaptureRequest(draft, reviewed) {
  if (reviewed !== true) throw new Error("Review the details and confirm that you already submitted this application.");
  const companyName = draft.companyName?.trim();
  const title = draft.title?.trim();
  const description = draft.description?.trim();
  if (!companyName || companyName.length < 2 || companyName.length > 200 || !title || title.length < 2 || title.length > 200) throw new Error("Enter the real employer and role title.");
  if (description && (description.length < 20 || description.length > 20_000)) throw new Error("Paste a real job description between 20 and 20,000 characters, or leave it blank to match a saved role.");
  return { captureId: draft.captureId, sourceUrl: normalizeCaptureUrl(draft.sourceUrl), companyName, title,
    ...(description ? { description } : {}), confirmation: draft.confirmedByPage ? "detected" : "manual", reviewed: true };
}
