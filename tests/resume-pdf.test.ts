import { describe, expect, it } from "vitest";
import { PDFDocument, PDFDict, PDFName, PDFHexString, PDFArray, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { createResumePdf } from "../src/lib/resumes/pdf";
import { validModelResume } from "./fixtures/resume";
import type { ResumeIdentity } from "../src/lib/resumes/types";

const pdfResume = () => {
  const value = validModelResume();
  return { ...value, education: value.education.map(({ cgpa, ...entry }) => ({ ...entry, ...(cgpa === null ? {} : { cgpa }) })) };
};

const identity: ResumeIdentity = { fullName: "José D’Souza", email: "jose@example.test", githubUrl: "https://github.com/student", linkedinUrl: "https://www.linkedin.com/in/student" };
// Read the PDF's public text operators and Unicode maps, independently of its layout implementation.
async function inspect(bytes: Uint8Array) {
  const document = await PDFDocument.load(bytes);
  let text = "";
  const positions: { x: number; y: number }[] = [];
  for (const page of document.getPages()) {
    const fonts = page.node.Resources()?.lookup(PDFName.of("Font"), PDFDict);
    const maps = new Map<string, Map<string, string>>();
    for (const [key, ref] of fonts?.entries() ?? []) {
      const font = document.context.lookup(ref, PDFDict);
      const cmap = font.lookup(PDFName.of("ToUnicode"));
      if (!(cmap instanceof PDFRawStream)) throw new Error("Expected an embedded Unicode character map.");
      const unicode = new Map<string, string>();
      const content = Buffer.from(decodePDFRawStream(cmap).decode()).toString();
      for (const [, code, hex] of content.matchAll(/<([0-9a-f]+)>\s+<([0-9a-f]+)>/gi)) {
        const data = Buffer.from(hex, "hex");
        if (data.length % 2 === 0) unicode.set(code.toUpperCase(), data.swap16().toString("utf16le"));
      }
      maps.set(key.toString().slice(1), unicode);
    }
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : [];
    let fontName = "";
    let marked = false;
    for (const ref of streams) {
      const stream = document.context.lookup(ref);
      if (!(stream instanceof PDFRawStream)) throw new Error("Expected a PDF content stream.");
      const content = Buffer.from(decodePDFRawStream(stream).decode()).toString();
      for (const match of content.matchAll(/\/([^\s]+)\s+[\d.]+\s+Tf|<([A-Fa-f0-9]+)>\s*Tj|1 0 0 1 ([\d.-]+) ([\d.-]+) Tm|\/ActualText\s+<([a-f0-9]+)>\s*>>\s*BDC|\b(EMC)\b/gi)) {
        if (match[1]) fontName = match[1];
        else if (match[2]) { if (!marked) { for (const code of match[2].match(/.{4}/g) ?? []) text += maps.get(fontName)?.get(code.toUpperCase()) ?? "�"; text += "\n"; } }
        else if (match[5]) { text += `${PDFHexString.of(match[5]).decodeText()}\n`; marked = true; }
        else if (match[6]) marked = false;
        else positions.push({ x: Number(match[3]), y: Number(match[4]) });
      }
    }
  }
  return { document, text, positions };
}

describe("saved resume PDF", () => {
  it("exports actual saved identity, links and complete resume text in ordinary A4 pages", async () => {
    const result = await inspect(await createResumePdf(pdfResume(), identity));
    expect(result.text).toContain("José D’Souza");
    expect(result.text).toContain("jose@example.test");
    expect(result.text).toContain("https://github.com/student");
    expect(result.text).toContain("Example College");
    expect(result.text).toContain("Education");
    expect(result.text).not.toMatch(/ATS|Keyword coverage|99%/);
    expect(result.document.getPage(0).getWidth()).toBeCloseTo(595.28, 1);
    expect(result.document.getPage(0).getHeight()).toBeCloseTo(841.89, 1);
  });
  it("wraps long unbroken words and paginates rather than clipping or dropping content", async () => {
    const value = pdfResume();
    value.experience = Array.from({ length: 12 }, (_, i) => ({ ...value.experience[0], company: `Company ${i}`, bullets: Array.from({ length: 10 }, () => "x".repeat(500)) }));
    const result = await inspect(await createResumePdf(value, identity));
    expect(result.document.getPageCount()).toBeGreaterThan(3);
    expect(result.text.match(/x/g)?.length).toBeGreaterThanOrEqual(60_000);
    expect(result.positions.every(({ x, y }) => x >= 40 && x <= 555 && y >= 40 && y <= 802)).toBe(true);
  });
  it("embeds Devanagari names without replacing them with missing glyphs", async () => {
    const result = await inspect(await createResumePdf(pdfResume(), { ...identity, fullName: "जय शर्मा" }));
    expect(result.text.replace(/\s/g, "")).toContain("जयशर्मा");
    expect(result.text).not.toContain("�");
  });
  it("rejects unsupported characters with an actionable error", async () => {
    await expect(createResumePdf(pdfResume(), { ...identity, fullName: "Student 🦄" })).rejects.toThrow(/unsupported.*U\+1F984/i);
  });
  it("rejects excessive documents explicitly rather than quietly truncating", async () => {
    const value = pdfResume(); value.summary = "x".repeat(200_000);
    await expect(createResumePdf(value, identity)).rejects.toThrow(/too long|too large|limit/i);
  });
});
