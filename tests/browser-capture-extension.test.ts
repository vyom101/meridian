import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCaptureRequest, detectConfirmation, normalizeCaptureUrl, providerForUrl } from "../extension/core.js";
import { readApplicationEvidence } from "../extension/content.js";

describe("reviewed capture extension", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("uses activeTab/storage/scripting with no history, cookies, background page access or external messaging", async () => {
    const manifest = JSON.parse(await readFile("extension/manifest.json", "utf8"));
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions.sort()).toEqual(["activeTab", "scripting", "storage"]);
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.optional_host_permissions).not.toContain("<all_urls>");
    expect(manifest.optional_host_permissions).not.toContain("https://*/*");
  });
  it("recognizes supported ATS hosts without trusting suffix lookalikes", () => {
    expect(providerForUrl("https://job-boards.greenhouse.io/acme/jobs/1")).toBe("greenhouse");
    expect(providerForUrl("https://jobs.lever.co/acme/1/thanks")).toBe("lever");
    expect(providerForUrl("https://jobs.ashbyhq.com/acme/1/application")).toBe("ashby");
    expect(providerForUrl("https://jobs.lever.co.evil.com/acme/1")).toBe("manual");
    expect(() => normalizeCaptureUrl("https://localhost/jobs/1")).toThrow();
    expect(() => normalizeCaptureUrl("https://linkedin.com/jobs/1")).toThrow();
  });
  it("detects actual confirmation language, not an unsubmitted form or optimistic future wording", () => {
    expect(detectConfirmation(["Your application has been submitted successfully."])).toBe(true);
    expect(detectConfirmation(["Thank you for applying!"])).toBe(true);
    expect(detectConfirmation(["Application received"])).toBe(true);
    expect(detectConfirmation(["Submit your application", "Your application will be submitted after review."])).toBe(false);
    expect(detectConfirmation(["Application not submitted. Please try again."])).toBe(false);
  });
  it("requires review even after page detection and omits absent JD instead of inventing one", () => {
    const draft = { captureId: "10000000-0000-4000-8000-000000000001", sourceUrl: "https://jobs.lever.co/acme/1/thanks?token=private", companyName: "Acme", title: "Engineer", description: "", confirmedByPage: true };
    expect(() => buildCaptureRequest(draft, false)).toThrow(/review/i);
    const submitted = buildCaptureRequest(draft, true);
    expect(submitted).toMatchObject({ sourceUrl: "https://jobs.lever.co/acme/1", reviewed: true, confirmation: "detected" });
    expect(submitted).not.toHaveProperty("description");
    expect(submitted).not.toHaveProperty("confirmedByPage");
  });
  it("reads bounded published job evidence and reduces confirmation to a boolean without reading form values", () => {
    const node = (content: string, insideForm = false) => ({
      closest: () => insideForm ? {} : null,
      cloneNode: () => ({ textContent: content, querySelectorAll: () => [] }),
      get value() { throw new Error("Form values must never be read"); },
    });
    const nodes: Record<string, ReturnType<typeof node>> = {
      h1: node("Engineer"), ".company-name": node("Acme"), "#job-description": node("Build well-tested TypeScript services for customers."),
      "[role='status']": node("Your application has been submitted successfully. Private Person"),
      ".app-title": node("Private application answer", true),
    };
    vi.stubGlobal("document", { querySelector: (selector: string) => nodes[selector], querySelectorAll: () => [] });
    const result = readApplicationEvidence();
    expect(result).toEqual({ title: "Engineer", companyName: "Acme", description: "Build well-tested TypeScript services for customers.", confirmedByPage: true });
    expect(JSON.stringify(result)).not.toContain("Private");
  });
  it("extracts published metadata without instantiating untrusted markup or keeping script content", () => {
    vi.stubGlobal("document", {
      querySelector: () => null,
      querySelectorAll: () => [{ textContent: JSON.stringify({ "@type": "JobPosting", title: "Engineer", hiringOrganization: { name: "Acme" }, description: '<p>Build TypeScript &amp; PostgreSQL services.</p><script>private script</script><img src="https://untrusted.example/pixel">' }) }],
      createElement: () => { throw new Error("Do not instantiate untrusted HTML"); },
    });
    expect(readApplicationEvidence()).toMatchObject({ title: "Engineer", companyName: "Acme", description: "Build TypeScript & PostgreSQL services." });
  });
});
