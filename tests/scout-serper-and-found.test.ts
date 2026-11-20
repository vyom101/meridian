import { expect, it } from "vitest";
import { createScoutDiscovery, createScoutSearchCache } from "../src/lib/agents/scout/search";
import { foundContacts } from "../src/lib/agents/scout/found";
import { readDashboardCommandStream } from "../src/lib/dashboard/command-stream";

// Test-only fixtures: fictional keys, people and companies.
const env = { SCOUT_SEARCH_PROVIDER: "serper", SERPER_API_KEY: "test-serper-key", DEEPSEEK_API_KEY: "test-deepseek-key" };

it("falls back to DeepSeek search when Serper is out of credits", async () => {
  const hosts: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = String(input); hosts.push(new URL(url).hostname);
    if (url.includes("serper")) return new Response("{}", { status: 402 });
    return new Response("{}", { status: 500 });
  };
  const discovery = createScoutDiscovery(env, { fetchImpl, cache: createScoutSearchCache() });
  await expect(discovery.search("Example Labs founder linkedin")).rejects.toMatchObject({ code: "SCOUT_DISCOVERY_FAILED" });
  expect(hosts[0]).toBe("google.serper.dev");
  expect(hosts.slice(1).every((host) => host.includes("deepseek"))).toBe(true);
  expect(hosts.length).toBeGreaterThan(1);
});

it("uses Serper alone when it answers", async () => {
  const hosts: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    hosts.push(new URL(String(input)).hostname);
    return new Response(JSON.stringify({ organic: [{ title: "Asha Rao - Founder - Example Labs | LinkedIn", link: "https://in.linkedin.com/in/asha-rao-example", snippet: "Founder at Example Labs" }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const pages = await createScoutDiscovery(env, { fetchImpl, cache: createScoutSearchCache() }).search("Example Labs founder linkedin");
  expect(pages).toHaveLength(1);
  expect(hosts).toEqual(["google.serper.dev"]);
});

it("turns a saved batch into contacts to show straight away, email first", () => {
  const evidence = [{ field: "contact", source_url: "https://example.com/team", quote: "Asha Rao, Founder" }];
  const found = foundContacts({
    companies: [{ name: "Example Labs", domain: "example.com", headcount_range: null, hq_location: null, work_policy: null, industry_tags: [], evidence } as never],
    contacts: [
      { company_domain: "example.com", full_name: "Asha Rao", job_title: "Founder", seniority_level: "cxo", email: null, linkedin_url: "https://www.linkedin.com/in/asha-rao-example", location: null, is_alumni: null, alumni_college_name: null, alumni_graduation_year: null, evidence } as never,
      { company_domain: "example.com", full_name: "Ravi Nair", job_title: "HR Manager", seniority_level: "manager", email: "ravi@example.com", linkedin_url: "https://www.linkedin.com/in/ravi-nair-example", location: null, is_alumni: null, alumni_college_name: null, alumni_graduation_year: null, evidence } as never,
    ],
  });
  expect(found).toEqual([
    { name: "Asha Rao", title: "Founder", company: "Example Labs", href: "https://www.linkedin.com/in/asha-rao-example" },
    { name: "Ravi Nair", title: "HR Manager", company: "Example Labs", href: "mailto:ravi@example.com" },
  ]);
});

it("passes contacts found so far through the answer stream", async () => {
  const found = [{ name: "Asha Rao", title: "Founder", company: "Example Labs", href: "https://www.linkedin.com/in/asha-rao-example" }];
  const body = `event: status\ndata: ${JSON.stringify({ message: "Saved 1 company and 1 contact.", found })}\n\nevent: result\ndata: ${JSON.stringify({ kind: "help", title: "t", message: "m", mode: "live", items: [] })}\n\nevent: done\ndata: {}\n\n`;
  const events: unknown[] = [];
  await readDashboardCommandStream(new Response(body, { headers: { "content-type": "text/event-stream" } }), (event) => events.push(event));
  expect(events[0]).toEqual({ type: "status", message: "Saved 1 company and 1 contact.", found });
});

import { companyFirstQuery, linkedinPeopleQuery } from "../src/lib/agents/scout/service";
it("looks for a named company's own site first, and its people on LinkedIn", () => {
  const filters = { company_name: "Example Labs", company_location: "Mumbai", is_alumni: null, seniority_level: "recruiter" as const, college_name: null, person_location: null };
  expect(companyFirstQuery(filters)).toBe('"Example Labs" official website about careers Mumbai');
  expect(companyFirstQuery({ ...filters, company_name: null })).toBeNull();
  expect(companyFirstQuery({ ...filters, is_alumni: true })).toBeNull();
  expect(linkedinPeopleQuery("Example Labs", filters)).toBe('site:linkedin.com/in "Example Labs" (recruiter OR HR OR "talent acquisition")');
});

import { matchingFoundContacts } from "../src/lib/agents/scout/found";
it("lists found-so-far alumni only when they match what was asked", () => {
  const evidence = [{ source_url: "https://example.com/team", quote: "Example" }];
  const company = (name: string, domain: string, tags: string[]) => ({ name, domain, headcount_range: "200+", hq_location: null, work_policy: null, industry_tags: tags, evidence });
  const person = (name: string, domain: string, college: string) => ({ company_domain: domain, full_name: name, job_title: "Analyst", seniority_level: "ic", email: null, linkedin_url: `https://www.linkedin.com/in/${name.toLowerCase().replace(" ", "-")}`, location: "Mumbai", is_alumni: true, alumni_college_name: college, alumni_graduation_year: null, evidence });
  const batch = {
    companies: [company("Example Bank", "examplebank.test", ["Banking"]), company("Example Software", "examplesoft.test", ["SaaS"])],
    contacts: [person("Asha Rao", "examplebank.test", "Example College"), person("Ravi Nair", "examplesoft.test", "Example College"), person("Meera Shah", "examplebank.test", "Other College"), person("Kabir Das", "unknown.test", "Example College")],
  } as never;
  const filters = { is_alumni: true, college_name: "Example College", seniority_level: null, person_location: null, company_name: null, industry: "Banking" };
  expect(matchingFoundContacts(batch, filters).map((found) => found.name)).toEqual(["Asha Rao"]);
  expect(matchingFoundContacts(batch, { ...filters, industry: null }).map((found) => found.name)).toEqual(["Asha Rao", "Ravi Nair", "Kabir Das"]);
});
