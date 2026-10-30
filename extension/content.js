/**
 * Injected only after an activeTab gesture on a supported ATS. This function is
 * self-contained because scripting.executeScript serializes it. Never reads
 * form values, arbitrary body text, cookies, storage or application attachments.
 */
export function readApplicationEvidence() {
  const text = (selector, maximum = 200) => {
    const element = document.querySelector(selector);
    if (!element || element.closest("form,input,textarea,select,[contenteditable]")) return "";
    const clone = element.cloneNode(true);
    clone.querySelectorAll("form,input,textarea,select,button,script,style,[contenteditable],[hidden]").forEach((node) => node.remove());
    return (clone.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, maximum);
  };
  const first = (selectors, maximum = 200) => selectors.map((selector) => text(selector, maximum)).find(Boolean) ?? "";
  let title = first([".app-title", ".posting-headline h2", "[data-testid='job-title']", ".ashby-job-posting-heading h1", "h1"]);
  let companyName = first([".company-name", ".posting-headline .company-name", "[data-testid='company-name']"]);
  let description = first(["#job-description", ".job__description", ".posting-description", ".job-posting-description", "[data-testid='job-description']", ".ashby-job-posting-description"], 12_000);
  // JobPosting is bounded published metadata, independent from candidate forms.
  for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0, 8)) {
    const raw = script.textContent ?? "";
    if (raw.length > 60_000) continue;
    try {
      const parsed = JSON.parse(raw);
      const values = Array.isArray(parsed) ? parsed : [parsed, ...(Array.isArray(parsed?.["@graph"]) ? parsed["@graph"] : [])];
      const posting = values.slice(0, 20).find((value) => value?.["@type"] === "JobPosting");
      if (!posting) continue;
      if (typeof posting.title === "string") title = posting.title.slice(0, 200);
      if (typeof posting.hiringOrganization?.name === "string") companyName = posting.hiringOrganization.name.slice(0, 200);
      if (typeof posting.description === "string") {
        // Treat markup as a string. Instantiating remote markup can load images
        // even in a detached element; this read-only extractor does neither.
        const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
        description = posting.description.slice(0, 30_000)
          .replace(/<(script|style|form|textarea|select)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
          .replace(/<[^>]*>/g, " ").replace(/&(?:amp|lt|gt|quot|nbsp);|&#39;/g, (entity) => entities[entity] ?? entity)
          .replace(/\s+/g, " ").trim().slice(0, 12_000);
      }
    } catch { /* Ignore malformed public metadata; manual review remains available. */ }
  }
  const confirmations = ["h1", "h2", "[role='status']", "#application_confirmation", ".application-confirmation", ".application-success", ".thank-you", "[data-testid='application-success']"].map((selector) => text(selector, 300));
  const confirmedByPage = confirmations.some((value) => !/\b(?:not submitted|not received|failed|could not|will be submitted|before submitting)\b/i.test(value)
    && /\b(?:application (?:has been |was )?(?:successfully )?(?:submitted|received)|thank you for (?:applying|your application)|thanks for applying)\b/i.test(value));
  // Send a boolean, not personal confirmation messages or email addresses.
  return { title, companyName, description, confirmedByPage };
}
