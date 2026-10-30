import { describe, expect, it } from "vitest";
import { parsePublishedAlumni, professionalHeadline } from "../src/lib/agents/scout/profile-fields";
import { noScoutFilters } from "./fixtures/scout";
const school = "Example College";
const filters = { ...noScoutFilters, is_alumni: true, college_name: school, person_location: "Mumbai" };
const source = { url: "https://in.linkedin.com/in/priya", title: "Priya Rao - Software Engineer at Acme | LinkedIn", content: "Priya Rao - Software Engineer at Acme | LinkedIn\nEducation: Example College · Location: Mumbai" };
describe("published alumni fields", () => {
  it.each(["CEO", "CTO", "CFO", "Designer", "Head of Engineering", "President"])("keeps professional title %s eligible for AI interpretation", (title) => {
    expect(professionalHeadline({ ...source, title: `Priya Rao - ${title} | Acme` })).toBe(true);
  });
  it.each([" | LinkedIn", " - LinkedIn"])("separates the employer from profile title metadata %s and preserves literal evidence", (suffix) => {
    const value = { ...source, title: source.title.replace(" | LinkedIn", suffix), content: source.content.replace(" | LinkedIn", suffix) };
    const [person] = parsePublishedAlumni([value], filters);
    expect(person).toMatchObject({ full_name: "Priya Rao", job_title: "Software Engineer", company_name: "Acme", location: "Mumbai" });
    expect(person.evidence[0].quote).toBe(value.content);
  });
  it.each([
    source.content.replace("Education: Example College", "Education: Other College"),
    source.content.replace("Location: Mumbai", "Location: Delhi"),
    source.content.replace("Education:", "Coworker's college:"),
  ])("rejects unsupported college, city or education fields", (content) => {
    expect(parsePublishedAlumni([{ ...source, content }], filters)).toEqual([]);
  });
  it("does not use a school club's vice presidency as a corporate job", () => {
    const value = { ...source, title: "Priya Rao - Vice President at Example College", content: "Priya Rao - Vice President at Example College\nEducation: Example College · Location: Mumbai" };
    expect(parsePublishedAlumni([value], filters)).toEqual([]);
  });
});
