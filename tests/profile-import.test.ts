import { describe, expect, it } from "vitest";
import { createProfileImportService, normalizeImportedProfile } from "../src/lib/profile-import/service";
import { mergeImportedProfile } from "../src/lib/profile-import/merge";
import { workspaceProfileSchema } from "../src/lib/workspace/schemas";
import { cvText, importedCv, blankProfile, student } from "./fixtures/profile-import";

describe("CV import into a reviewable onboarding draft", () => {
  it("makes one extraction call and converts evidenced month dates without saving the profile", async () => {
    let calls = 0;
    const reservations: string[] = [];
    const service = createProfileImportService({ model: { async extract(text) { calls++; expect(text).toBe(cvText); return importedCv(); } }, reserve: async (id) => { reservations.push(id); } });
    const result = await service.import(student, { text: cvText, consent: true });
    expect(result.draft).toMatchObject({ fullName: "Asha Rao", graduationYear: 2027, cgpa: 8.7,
      past_experience: [{ company: "Acme Labs", start_date: "2025-06", end_date: "2025-08", bullets: ["Built a React application with PostgreSQL."] }],
      certificates: [{ issued_at: "2025-09" }] });
    expect(calls).toBe(1);
    expect(reservations).toEqual([student.userId]);
    expect(result.draft).not.toHaveProperty("email");
    expect(result.draft).not.toHaveProperty("collegeSharing");
  });

  it("does not send unconsented, oversized, sparse or wrong-role requests to a provider", async () => {
    let calls = 0;
    const service = createProfileImportService({ model: { async extract() { calls++; return importedCv(); } }, reserve: async () => { throw new Error("Unexpected reservation"); } });
    for (const body of [{ text: cvText, consent: false }, { text: "image", consent: true }, { text: "a".repeat(10_001), consent: true }, { text: cvText, consent: true, userId: student.userId }]) {
      await expect(service.import(student, body)).rejects.toMatchObject({ status: 400 });
    }
    await expect(service.import({ ...student, role: "tpo" }, { text: cvText, consent: true })).rejects.toMatchObject({ status: 403 });
    expect(calls).toBe(0);
  });

  it("honors the persistent usage reservation before calling a model", async () => {
    let calls = 0;
    const failure = Object.assign(new Error("Wait before another import."), { status: 429 });
    const service = createProfileImportService({ model: { async extract() { calls++; return importedCv(); } }, reserve: async () => { throw failure; } });
    await expect(service.import(student, { text: cvText, consent: true })).rejects.toBe(failure);
    expect(calls).toBe(0);
  });

  it("drops unsupported facts, made-up skills and unsafe or unrelated profile links", () => {
    const candidate = { ...importedCv(), fullName: "Invented Student", githubUsername: "another-user", linkedinUrl: "https://evil.example/in/asha-rao", skills: ["React", "Rust", "C"] };
    const result = normalizeImportedProfile(cvText, candidate);
    expect(result.draft.fullName).toBeNull();
    expect(result.draft.githubUsername).toBeNull();
    expect(result.draft.linkedinUrl).toBeNull();
    expect(result.draft.skills).toEqual(["React"]);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("leaves missing dates and years blank instead of inventing January or a current role", () => {
    const candidate = importedCv();
    const result = normalizeImportedProfile(cvText.replace("June 2025 – August 2025", "2025").replace("Expected 2027", "Currently studying"), {
      ...candidate, graduationYear: null, cgpa: null,
      education: [{ ...candidate.education[0], graduation_year: null, cgpa: null }],
      past_experience: [{ ...candidate.past_experience[0], start_date: "2025", end_date: null, is_current: false }],
    });
    expect(result.draft.education[0].graduation_year).toBeNull();
    expect(result.draft.past_experience[0]).toMatchObject({ start_date: "", end_date: "" });
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("does not convert percentages or a four-point GPA into the form's ten-point CGPA", () => {
    const result = normalizeImportedProfile(cvText.replace("CGPA: 8.70/10", "GPA: 3.8/4"), { ...importedCv(), cgpa: 3.8 });
    expect(result.draft.cgpa).toBeNull();
    expect(result.draft.education[0].cgpa).toBeUndefined();
  });

  it("requires a complete LinkedIn profile match and explicit current-role date evidence", () => {
    const candidate = importedCv();
    const result = normalizeImportedProfile(cvText.replace("linkedin.com/in/asha-rao", "linkedin.com/in/asha-rao-other") + "\nCurrent skills", {
      ...candidate, past_experience: [{ ...candidate.past_experience[0], is_current: true, end_date: null }],
    });
    expect(result.draft.linkedinUrl).toBeNull();
    expect(result.draft.past_experience[0].end_date).toBe("");
  });

  it("fills empty fields while preserving manual work, consent and duplicate-free sections", () => {
    const { draft } = normalizeImportedProfile(cvText, importedCv());
    const current = { ...blankProfile, skills: ["React"], collegeSharing: true };
    const filled = mergeImportedProfile(current, draft);
    expect(filled).toMatchObject({ fullName: "Asha", collegeName: "Example Institute of Technology", githubUsername: "asha-rao", collegeSharing: true });
    expect(filled.skills).toEqual(["React", "TypeScript", "PostgreSQL"]);
    expect(mergeImportedProfile(filled, draft)).toEqual(filled);
    expect(current).toEqual({ ...blankProfile, skills: ["React"], collegeSharing: true });
  });

  it("produces a complete draft accepted by the existing profile-save contract", () => {
    const { draft } = normalizeImportedProfile(cvText, importedCv());
    expect(workspaceProfileSchema.safeParse(mergeImportedProfile(blankProfile, draft)).success).toBe(true);
  });

  it("requires review of missing dates before the draft can be saved", () => {
    const candidate = importedCv();
    const { draft } = normalizeImportedProfile(cvText, { ...candidate, past_experience: [{ ...candidate.past_experience[0], start_date: null, end_date: null }] });
    const merged = mergeImportedProfile(blankProfile, draft);
    expect(workspaceProfileSchema.safeParse(merged).success).toBe(false);
    merged.past_experience[0] = { ...merged.past_experience[0], start_date: "2025-06", end_date: "2025-08" };
    expect(workspaceProfileSchema.safeParse(merged).success).toBe(true);
  });

  it("leaves ambiguous full numeric dates blank instead of matching their trailing month/year", () => {
    const candidate = importedCv();
    const { draft } = normalizeImportedProfile(cvText + "\n06/10/2025", { ...candidate,
      past_experience: [{ ...candidate.past_experience[0], start_date: "06/10/2025" }],
    });
    expect(draft.past_experience[0].start_date).toBe("");
  });

  it("fills missing values inside matching education entries without replacing known values", () => {
    const { draft } = normalizeImportedProfile(cvText, importedCv());
    const current = { ...blankProfile, education: [{ institution: "Example Institute of Technology", degree: "B.Tech Computer Engineering", graduation_year: null }] };
    const merged = mergeImportedProfile(current, draft);
    expect(merged.education).toEqual([{ institution: "Example Institute of Technology", degree: "B.Tech Computer Engineering", graduation_year: 2027, cgpa: 8.7 }]);
    expect(current.education[0].graduation_year).toBeNull();
    const known = { ...current, education: [{ ...current.education[0], graduation_year: 2028, cgpa: 9 }] };
    expect(mergeImportedProfile(known, draft).education).toEqual(known.education);
  });

  it("does not treat the internship year as a graduation year", () => {
    const candidate = importedCv();
    const { draft, warnings } = normalizeImportedProfile(cvText, { ...candidate, graduationYear: 2025,
      education: [{ ...candidate.education[0], graduation_year: 2025 }],
    });
    expect(draft.graduationYear).toBeNull();
    expect(draft.education[0].graduation_year).toBeNull();
    expect(warnings.length).toBeGreaterThan(0);
  });

  it("fills missing experience and certificate fields inside matching entries", () => {
    const { draft } = normalizeImportedProfile(cvText, importedCv());
    const current = { ...blankProfile,
      past_experience: [{ company: "Acme Labs", title: "Software Intern", start_date: "", end_date: "", bullets: [] }],
      certificates: [{ name: "Cloud Practitioner", issuer: "", issued_at: "" }],
    };
    const merged = mergeImportedProfile(current, draft);
    expect(merged.past_experience).toHaveLength(1);
    expect(merged.past_experience[0]).toMatchObject({ start_date: "2025-06", end_date: "2025-08" });
    expect(merged.certificates).toEqual([{ name: "Cloud Practitioner", issuer: "Example Academy", issued_at: "2025-09" }]);
  });
});
