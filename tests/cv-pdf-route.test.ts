import { describe, expect, it } from "vitest";
import { createCvPdfHandler } from "../src/lib/resumes/cv-pdf-http";
import { createResumePdf } from "../src/lib/resumes/pdf";
import { atsResumeSchema } from "../src/lib/agents/cv-generator/schemas";
import { validModelResume } from "./fixtures/resume";

const appUrl = "https://placement.example";
const request = (body: unknown, origin = appUrl) => new Request(`${appUrl}/api/workspace/cv-pdf`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });

describe("assistant CV download", () => {
  process.env.APP_URL = appUrl;
  const identities: unknown[] = [];
  const handler = (role: "student" | "tpo" = "student") => createCvPdfHandler({
    requireSession: async () => ({ userId: "13000000-0000-4000-8000-000000000003", role }),
    readIdentity: async () => ({ fullName: "Account Owner", email: "owner@student.example", githubUrl: null, linkedinUrl: null }),
    createPdf: async (resume, identity) => { identities.push(identity); return createResumePdf(resume, identity); },
  });

  it("returns a real PDF named after the signed-in student, using their account details", async () => {
    const response = await handler()(request({ resume: atsResumeSchema.parse(validModelResume()) }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="account-owner-cv.pdf"');
    expect(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    expect(identities.at(-1)).toMatchObject({ fullName: "Account Owner", email: "owner@student.example" });
  });

  it("refuses other roles, other sites and malformed CVs", async () => {
    expect((await handler("tpo")(request({ resume: atsResumeSchema.parse(validModelResume()) }))).status).toBe(403);
    expect((await handler()(request({ resume: atsResumeSchema.parse(validModelResume()) }, "https://elsewhere.example"))).status).toBe(403);
    expect((await handler()(request({ resume: { target_role: "x" } }))).status).toBe(400);
  });
});
