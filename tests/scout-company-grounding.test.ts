import { describe, expect, it } from "vitest";
import { groundCompany } from "../src/lib/agents/scout/company-grounding";
import { validateDiscoveryBatch } from "../src/lib/agents/scout/evidence";
import { assessCompany } from "../src/lib/agents/scout/companies";
import { noScoutFilters } from "./fixtures/scout";

const sources = [
  { url: "https://examplelabs.example/jobs", title: "Careers at Example Labs Pvt. Ltd.", content: "Careers at Example Labs Pvt. Ltd.\nExample Labs Pvt. Ltd. builds AI tools." },
  { url: "https://examplelabs.example/about", title: "Example Labs", content: "Example Labs\nWe are an AI adoption agency. Our hybrid team works between offices in Gurugram and Mumbai, plus remote teammates." },
  { url: "https://directory.example/example-labs", title: "Example Labs", content: "Example Labs official website examplelabs.example. Employees 10 - 49." },
];
const company = { name: "Example Labs Pvt. Ltd.", domain: "examplelabs.example", headcount_range: "10-49", hq_location: "Gurugram and Mumbai, India", work_policy: "hybrid" as const, industry_tags: ["AI adoption agency", "Invented industry"], evidence: [
  { source_url: sources[1].url, quote: "We are an AI adoption agency." },
  { source_url: sources[1].url, quote: "Our hybrid team works between offices in Gurugram and Mumbai, plus remote teammates." },
  { source_url: sources[2].url, quote: "Employees 10 - 49." },
] };

describe("source-grounded company records", () => {
  it("keeps the target company's own logo heading while excluding other company sections", () => {
    const name = "Example Labs";
    const page = { url: "https://directory.example/example-labs", title: name, content: `${name} company logo\nOfficial website examplelabs.example. Headquarters: Mumbai. Hybrid work.` };
    expect(groundCompany({ ...company, name, hq_location: "Mumbai", headcount_range: null, industry_tags: [], evidence: [{ source_url: page.url, quote: page.content }] }, [page])).toMatchObject({ hq_location: "Mumbai", work_policy: "hybrid" });
  });
  it("retains supported metadata, recovers literal identity evidence, and leaves unsupported composites unknown", () => {
    const grounded = groundCompany(company, sources);
    expect(grounded).toMatchObject({ name: company.name, domain: company.domain, headcount_range: "10-49", work_policy: "hybrid", hq_location: null, industry_tags: ["AI adoption agency"] });
    expect(grounded?.evidence.some((proof) => proof.source_url === sources[0].url && proof.quote.includes(company.name))).toBe(true);
    expect(() => validateDiscoveryBatch({ companies: [grounded], contacts: [] }, sources)).not.toThrow();
  });
  it("does not erase valid metadata quotes because the page heading was in a separate passage", () => {
    const text = "Example Labs Pvt. Ltd. official website.\n" + "Navigation. ".repeat(180) + "\nHeadquarters: Mumbai. Hybrid work.";
    const page = { url: "https://examplelabs.example/about", title: company.name, content: text };
    const grounded = groundCompany({ ...company, hq_location: "Mumbai", headcount_range: null, industry_tags: [], evidence: [{ source_url: page.url, quote: "Headquarters: Mumbai. Hybrid work." }] }, [page]);
    expect(grounded).toMatchObject({ hq_location: "Mumbai", work_policy: "hybrid" });
    expect(grounded?.evidence.some((proof) => proof.quote.startsWith(company.name) && proof.quote.endsWith("Headquarters: Mumbai. Hybrid work."))).toBe(true);
    const card = { company_id: "verified", company_name: company.name, company_domain: company.domain, company_location: grounded!.hq_location, work_policy: grounded!.work_policy, headcount_range: null, industry_tags: [], contact_id: null, contact_name: null, title: null, is_alumni: null, alumni_college_name: null, action: null, company_provenance: grounded!.evidence };
    expect(assessCompany(card, { ...noScoutFilters, company_location: "Mumbai", work_policy: "hybrid" }, "Find hybrid companies in Mumbai")).toMatchObject({ excluded: false, reasons: [] });
  });
  it("does not turn a separate recommended employer's facts into a matching company", () => {
    const page = { url: "https://examplelabs.example/about", title: company.name, content: `${company.name} official website.\nRecommended companies: Other Labs. Headquarters: Mumbai. Hybrid work.` };
    const grounded = groundCompany({ ...company, hq_location: "Mumbai", headcount_range: null, industry_tags: [], evidence: [{ source_url: page.url, quote: "Headquarters: Mumbai. Hybrid work." }] }, [page]);
    expect(grounded).toMatchObject({ hq_location: null, work_policy: null });
    const card = { company_id: "verified", company_name: company.name, company_domain: company.domain, company_location: grounded!.hq_location, work_policy: grounded!.work_policy, headcount_range: null, industry_tags: [], contact_id: null, contact_name: null, title: null, is_alumni: null, alumni_college_name: null, action: null, company_provenance: grounded!.evidence };
    expect(assessCompany(card, { ...noScoutFilters, company_location: "Mumbai", work_policy: "hybrid" }, "Find hybrid companies in Mumbai").reasons).toHaveLength(2);
  });
  it("omits a company whose identity or official domain cannot be proved", () => {
    expect(groundCompany({ ...company, name: "Unrelated Company" }, sources)).toBeNull();
    expect(groundCompany({ ...company, domain: "unrelated.example" }, sources)).toBeNull();
    expect(groundCompany({ ...company, domain: "https://" }, sources)).toBeNull();
  });
  it("does not restore another employer's directory facts through identity recovery", () => {
    const page = { url: "https://directory.example/example-labs", title: company.name, content: `${company.name} official website examplelabs.example.\nRecommended companies: Other Labs. Headquarters: Mumbai. Hybrid work. Employees: 15.` };
    const grounded = groundCompany({ ...company, hq_location: "Mumbai", headcount_range: "15", industry_tags: [], evidence: [{ source_url: page.url, quote: "Headquarters: Mumbai. Hybrid work. Employees: 15." }] }, [page]);
    expect(grounded).toMatchObject({ name: company.name, hq_location: null, work_policy: null, headcount_range: null });
  });
});
