import { describe, expect, it } from "vitest";
import { formatResumeText, getSafeResultHref } from "../src/components/dashboard/command-bar";
import type { TailoredCv } from "../src/db/schema/profile-types";

const resume: TailoredCv = {
  target_role: "Developer", ats_match_score: 80, matched_keywords: ["TypeScript"], summary: "Builds useful software.",
  skills_categorized: { languages: ["TypeScript"], tools: ["Git"] },
  experience: [{ company: "Example", title: "Intern", start_date: "2025", end_date: null, bullets: ["Built a student portal."] }],
  selected_github_projects: [{ name: "Portal", url: "https://github.com/example/portal", technologies: ["TypeScript"], bullets: ["Implemented accessible forms."] }],
  education: [{ institution: "Example College", degree: "B.Tech", graduation_year: 2027, cgpa: 8.5 }],
  certifications: [{ name: "Cloud fundamentals", issuer: "Example Academy", issued_at: "2025" }],
};

describe("assistant result actions", () => {
  it.each(["javascript:alert(1)", "data:text/html,unsafe", "/private", "file:///private", "https://user:pass@example.com", "mailto:contact@example.com%0d%0aBcc:someone@example.com"])("rejects unsafe result URLs %s", (href) => {
    expect(getSafeResultHref(href, "live")).toBeUndefined();
  });
  it.each(["https://example.com/role", "http://example.com/role", "mailto:contact@example.com"])("keeps explicit supported links in live answers", (href) => {
    expect(getSafeResultHref(href, "live")).toBe(href);
  });
  it("does not turn fictional sample contacts into external actions", () => {
    expect(getSafeResultHref("https://linkedin.com/in/example", "demo")).toBeUndefined();
    expect(getSafeResultHref("mailto:sample@example.com", "demo")).toBeUndefined();
  });
  it("downloads readable resume sections and evidence, without a JSON payload or an invented score", () => {
    const text = formatResumeText(resume, "Mira Shah");
    expect(text).toContain("Mira Shah\nDeveloper");
    expect(text).toContain("EXPERIENCE\nIntern | Example | 2025 – Present\n- Built a student portal.");
    expect(text).toContain("PROJECTS\nPortal | TypeScript\nhttps://github.com/example/portal\n- Implemented accessible forms.");
    expect(text).toContain("EDUCATION\nB.Tech | Example College | 2027 | CGPA 8.5");
    expect(text).toContain("CERTIFICATIONS\nCloud fundamentals | Example Academy | 2025");
    expect(text).not.toContain('"ats_match_score"');
    expect(text).not.toContain("80");
  });
});
