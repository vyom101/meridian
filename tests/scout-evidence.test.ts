import { describe, expect, it } from "vitest";
import { canonicalCompanyDomain, canonicalLinkedinUrl, validateDiscoveryBatch } from "../src/lib/agents/scout/evidence";
import { scoutBatch, scoutSource } from "./fixtures/scout";

describe("Scout sourced evidence", () => {
  it("accepts an official leadership card with adjacent role, name and that person's published LinkedIn", () => {
    const source = { url: "https://acme.example/about", title: "About Acme", content: "Acme official website acme.example.\n## Leadership\n\nFounder & CEO\n\n### Ada Example\n\nBuilds Acme.\n[LinkedIn](https://www.linkedin.com/in/ada-example)\n\n## Our values" };
    const company = { name: "Acme", domain: "acme.example", headcount_range: null, hq_location: null, work_policy: null, industry_tags: [], evidence: [{ source_url: source.url, quote: source.content }] };
    const contact = { company_domain: company.domain, full_name: "Ada Example", job_title: "Founder & CEO", seniority_level: "cxo", email: null, linkedin_url: "https://www.linkedin.com/in/ada-example", location: null, is_alumni: null, alumni_college_name: null, alumni_graduation_year: null, evidence: company.evidence };
    expect(validateDiscoveryBatch({ companies: [company], contacts: [contact] }, [source]).contacts[0].full_name).toBe("Ada Example");
    for (const content of [source.content.replace("Founder & CEO", "Former Founder & CEO"), source.content.replace("### Ada Example", "### Someone Else")]) {
      const changed = { ...source, content };
      const evidence = [{ source_url: changed.url, quote: content }];
      expect(() => validateDiscoveryBatch({ companies: [{ ...company, evidence }], contacts: [{ ...contact, evidence }] }, [changed])).toThrow();
    }
    const unrelated = { ...source, content: source.content.replace("[LinkedIn]", "## Other founder\n[LinkedIn]") };
    const evidence = [{ source_url: source.url, quote: unrelated.content }];
    expect(() => validateDiscoveryBatch({ companies: [{ ...company, evidence }], contacts: [{ ...contact, evidence }] }, [unrelated])).toThrow();
    const borrowed = { ...source, content: "Acme official website acme.example.\n## Leadership\n### Bob Example\nFounder & CEO\n### Ada Example\nSoftware Engineer\n[LinkedIn](https://www.linkedin.com/in/ada-example)" };
    const borrowedEvidence = [{ source_url: source.url, quote: borrowed.content }];
    expect(() => validateDiscoveryBatch({ companies: [{ ...company, evidence: borrowedEvidence }], contacts: [{ ...contact, evidence: borrowedEvidence }] }, [borrowed])).toThrow();
    const missingOwnRole = { ...borrowed, content: borrowed.content.replace("Software Engineer\n", "") };
    const missingEvidence = [{ source_url: source.url, quote: missingOwnRole.content }];
    expect(() => validateDiscoveryBatch({ companies: [{ ...company, evidence: missingEvidence }], contacts: [{ ...contact, evidence: missingEvidence }] }, [missingOwnRole])).toThrow();
  });
  it("preserves a published exact staff count instead of inventing the requested range", () => {
    const source = scoutSource(); source.content = source.content.replace("10-20 employees", "20 employees");
    const batch = scoutBatch(); batch.companies[0].headcount_range = "20";
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(validateDiscoveryBatch(batch, [source]).companies[0].headcount_range).toBe("20");
    batch.companies[0].headcount_range = "10-20";
    expect(() => validateDiscoveryBatch(batch, [source])).toThrow();
  });
  it("accepts an official careers subdomain as evidence for its employer domain", () => {
    const source = { url: "https://careers.acme.com/jobs", title: "Acme careers", content: "Acme official careers" };
    const batch = { companies: [{ name: "Acme", domain: "acme.com", headcount_range: null, hq_location: null, work_policy: null, industry_tags: [], evidence: [{ source_url: source.url, quote: source.content }] }], contacts: [] };
    expect(validateDiscoveryBatch(batch, [source]).companies[0].domain).toBe("acme.com");
    for (const url of ["https://careers.acme.com.attacker.example/jobs", "https://fakeacme.com/jobs"]) {
      const value = { ...source, url };
      expect(() => validateDiscoveryBatch({ ...batch, companies: [{ ...batch.companies[0], evidence: [{ source_url: url, quote: source.content }] }] }, [value])).toThrow();
    }
  });
  it.each(["co.uk", "github.io"])("rejects a shared/public suffix as a company identity: %s", (domain) => {
    expect(() => canonicalCompanyDomain(domain)).toThrow();
  });
  it("accepts exact published facts and normalizes natural keys", () => {
    const batch = scoutBatch();
    batch.companies[0].domain = "https://WWW.ACME1.EXAMPLE/";
    batch.contacts[0].linkedin_url = "https://in.linkedin.com/in/PRIYA-1/?trk=people";
    expect(validateDiscoveryBatch(batch, [scoutSource()])).toMatchObject({ companies: [{ domain: "acme1.example" }], contacts: [{ linkedin_url: "https://www.linkedin.com/in/priya-1", email: "priya@acme1.example" }] });
  });
  it.each([
    ["name", (batch: ReturnType<typeof scoutBatch>) => { batch.companies[0].name = "Invented LLC"; }],
    ["email", (batch: ReturnType<typeof scoutBatch>) => { batch.contacts[0].email = "guessed@acme1.example"; }],
    ["personal email", (batch: ReturnType<typeof scoutBatch>) => { batch.contacts[0].email = "priya@gmail.com"; }],
    ["college", (batch: ReturnType<typeof scoutBatch>) => { batch.contacts[0].alumni_college_name = "Unrelated College"; }],
    ["policy", (batch: ReturnType<typeof scoutBatch>) => { batch.companies[0].work_policy = "remote"; }],
    ["source", (batch: ReturnType<typeof scoutBatch>) => { batch.contacts[0].evidence[0].source_url = "https://fabricated.example/"; }],
    ["quote", (batch: ReturnType<typeof scoutBatch>) => { batch.companies[0].evidence[0].quote += " invented source text"; }],
    ["LinkedIn", (batch: ReturnType<typeof scoutBatch>) => { batch.contacts[0].linkedin_url = "https://linkedin.com/company/acme"; }],
  ])("rejects unsupported %s rather than saving it", (_kind, mutate) => {
    const batch = scoutBatch();
    mutate(batch);
    expect(() => validateDiscoveryBatch(batch, [scoutSource()])).toThrow();
  });
  it("requires LinkedIn even if an email is published", () => {
    expect(() => validateDiscoveryBatch({ ...scoutBatch(), contacts: [{ ...scoutBatch().contacts[0], linkedin_url: null }] }, [scoutSource()])).toThrow();
  });
  it("does not accept an email substring inside a different published address", () => {
    const source = scoutSource();
    source.content = source.content.replace("Contact priya@", "Contact not-priya@");
    const batch = scoutBatch();
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(() => validateDiscoveryBatch(batch, [source])).toThrow();
  });
  it("does not treat a Vice President as a C-suite executive", () => {
    const source = scoutSource();
    source.content = source.content.replace("VP of Engineering", "Vice President of Engineering");
    const batch = scoutBatch();
    batch.contacts[0].job_title = "Vice President of Engineering";
    batch.contacts[0].seniority_level = "cxo";
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(() => validateDiscoveryBatch(batch, [source])).toThrow();
  });
  it("does not turn an explicit denial of alumni status into an alumni claim", () => {
    const source = scoutSource();
    source.content = source.content.replace("is an alumnus", "is not an alumnus");
    const batch = scoutBatch();
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(() => validateDiscoveryBatch(batch, [source])).toThrow();
  });

  it("does not assign a colleague's education to the named contact", () => {
    const source = scoutSource();
    source.content = source.content.replace("Priya 1 is an alumnus", "A different colleague is an alumnus");
    const batch = scoutBatch();
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(() => validateDiscoveryBatch(batch, [source])).toThrow();
  });

  it("does not classify Assistant Vice President as VP-plus", () => {
    const source = scoutSource(); source.content = source.content.replace("VP of Engineering", "Assistant Vice President");
    const batch = scoutBatch(); batch.contacts[0].job_title = "Assistant Vice President";
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(() => validateDiscoveryBatch(batch, [source])).toThrow();
  });

  it("does not transfer a student club VP title to an unrelated employer", () => {
    const source = scoutSource();
    source.content = source.content.replace("Priya 1 is VP of Engineering at Acme 1 in Mumbai", "Priya 1 is Vice President at the college club. Experience: Acme 1 in Mumbai");
    const batch = scoutBatch(); batch.contacts[0].job_title = "Vice President";
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(() => validateDiscoveryBatch(batch, [source])).toThrow();
  });
  it("retains a published headcount range outside the example buckets", () => {
    const source = scoutSource();
    source.content = source.content.replace("10-20", "11-50");
    const batch = scoutBatch();
    batch.companies[0].headcount_range = "11-50";
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(validateDiscoveryBatch(batch, [source]).companies[0].headcount_range).toBe("11-50");
  });
  it("recognizes typographic headcount separators without broadening the numeric range", () => {
    const source = scoutSource();
    source.content = source.content.replace("10-20", "10 – 20");
    const batch = scoutBatch();
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(validateDiscoveryBatch(batch, [source]).companies[0].headcount_range).toBe("10-20");
  });
  it("recognizes a published on-site policy as the onsite enum", () => {
    const source = scoutSource();
    source.content = source.content.replace("hybrid", "on-site");
    const batch = scoutBatch();
    batch.companies[0].work_policy = "onsite";
    for (const record of [...batch.companies, ...batch.contacts]) record.evidence[0].quote = source.content;
    expect(validateDiscoveryBatch(batch, [source]).companies[0].work_policy).toBe("onsite");
  });
  it.each(["localhost", "127.0.0.1", "https://user:secret@acme.example/", "https://linkedin.com/company/acme", "javascript:alert(1)"])("rejects invalid company key %s", (value) => {
    expect(() => canonicalCompanyDomain(value)).toThrow();
  });
  it.each(["https://linkedin.com.evil.example/in/priya", "https://linkedin.com/in/priya/extra", "http://linkedin.com/in/priya", "https://user:secret@linkedin.com/in/priya", "https://linkedin.com/in/%2fadmin"])("rejects invalid contact channel %s", (value) => {
    expect(() => canonicalLinkedinUrl(value)).toThrow();
  });
});
