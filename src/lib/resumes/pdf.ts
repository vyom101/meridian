import { readFile } from "node:fs/promises";
import path from "node:path";
import "regenerator-runtime/runtime.js";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, PDFName, PDFHexString, PDFOperator, PDFOperatorNames, endMarkedContent, type PDFFont } from "pdf-lib";
import type { TailoredCv } from "../../db/schema/profile-types";
import type { ResumeIdentity } from "./types";

export class ResumePdfError extends Error {
  constructor(public code: "UNSUPPORTED_GLYPH" | "DOCUMENT_TOO_LARGE" | "FONT_UNAVAILABLE", message: string) { super(message); this.name = "ResumePdfError"; }
}
const fontNames = ["NotoSans-Regular.ttf", "NotoSans-Bold.ttf", "NotoSansDevanagari-Regular.ttf", "NotoSansDevanagari-Bold.ttf"];
let fontBytes: Promise<Buffer[]> | undefined;
function loadFonts() {
  fontBytes ??= Promise.all(fontNames.map((name) => readFile(path.join(process.cwd(), "public", "fonts", "resume", name)))).catch(() => {
    fontBytes = undefined;
    throw new ResumePdfError("FONT_UNAVAILABLE", "The local resume fonts could not be loaded. Ask the administrator to restore the resume font assets.");
  });
  return fontBytes;
}
type FontChoice = { font: PDFFont; characters: Set<number> };
type Run = { font: PDFFont; text: string };
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });
const graphemes = (text: string) => Array.from(segmenter.segment(text), (part) => part.segment);

/** Export only a reviewed, immutable saved version and its frozen owner identity. */
export async function createResumePdf(resume: TailoredCv, identity: ResumeIdentity): Promise<Uint8Array> {
  if (JSON.stringify({ resume, identity }).length > 120_000) throw new ResumePdfError("DOCUMENT_TOO_LARGE", "This resume is too long to export. Shorten the saved version to fewer than 120,000 characters.");
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const fonts = await Promise.all((await loadFonts()).map((bytes) => document.embedFont(bytes, { subset: true })));
  const choices = fonts.map((font) => ({ font, characters: new Set(font.getCharacterSet()) }));
  const regular = [choices[0], choices[2]], bold = [choices[1], choices[3]];
  document.setTitle(`${identity.fullName} - ${resume.target_role}`);
  document.setAuthor(identity.fullName);
  document.setSubject("Resume");
  document.setCreator("Placement");

  function runs(text: string, family: FontChoice[]): Run[] {
    if ([...text].every((character) => family[0].characters.has(character.codePointAt(0)!))) return [{ font: family[0].font, text }];
    const result: Run[] = [];
    for (const cluster of graphemes(text)) {
      const points = [...cluster].map((character) => character.codePointAt(0)!);
      const choice = family.find((item) => points.every((point) => item.characters.has(point)));
      if (!choice) {
        const missing = points.find((point) => !family.some((item) => item.characters.has(point))) ?? points[0];
        throw new ResumePdfError("UNSUPPORTED_GLYPH", `Unsupported resume character U+${missing.toString(16).toUpperCase()}. Edit this character or ask the administrator to add a licensed font for this script.`);
      }
      const last = result[result.length - 1];
      if (last?.font === choice.font) last.text += cluster;
      else result.push({ font: choice.font, text: cluster });
    }
    return result;
  }
  const widthCache = new Map<string, number>();
  function width(text: string, size: number, family: FontChoice[]) {
    const key = `${family === bold ? "b" : "r"}:${size}:${text}`;
    const cached = widthCache.get(key);
    if (cached !== undefined) return cached;
    const measured = runs(text, family).reduce((total, run) => total + run.font.widthOfTextAtSize(run.text, size), 0);
    if (widthCache.size < 10_000) widthCache.set(key, measured);
    return measured;
  }
  const pageWidth = 595.28, pageHeight = 841.89, margin = 48, contentWidth = pageWidth - 2 * margin;
  let page = document.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin - 15;
  function reserve(height: number) {
    if (y - height >= margin) return;
    if (document.getPageCount() >= 30) throw new ResumePdfError("DOCUMENT_TOO_LARGE", "This resume exceeds the 30 page export limit. Shorten the saved version and try again.");
    page = document.addPage([pageWidth, pageHeight]); y = pageHeight - margin - 15;
  }
  function line(text: string, size: number, family: FontChoice[], indent: number) {
    const height = size * 1.6;
    reserve(height);
    let x = margin + indent;
    // Complex-script glyphs have a visual order; ActualText retains logical Unicode for copying and extraction.
    page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of("Span"), document.context.obj({ ActualText: PDFHexString.fromText(text) }).toString()]));
    for (const run of runs(text, family)) {
      page.drawText(run.text, { x, y, size, font: run.font });
      x += run.font.widthOfTextAtSize(run.text, size);
    }
    page.pushOperators(endMarkedContent());
    y -= height;
  }
  function paragraph(text: string, size = 10.2, family = regular, indent = 0) {
    const available = contentWidth - indent;
    for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
      let current = "";
      const words = raw.trim().split(/\s+/).filter(Boolean);
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (width(candidate, size, family) <= available) { current = candidate; continue; }
        if (current) { line(current, size, family, indent); current = ""; }
        if (width(word, size, family) <= available) { current = word; continue; }
        for (const cluster of graphemes(word)) {
          if (width(current + cluster, size, family) > available && current) { line(current, size, family, indent); current = ""; }
          if (width(cluster, size, family) > available) throw new ResumePdfError("DOCUMENT_TOO_LARGE", "A resume character cluster is too large for the page. Shorten the affected text.");
          current += cluster;
        }
      }
      if (current) line(current, size, family, indent);
      if (!words.length) { reserve(size * 1.6); y -= size * 1.6; }
    }
    y -= 4;
  }
  function heading(text: string) { reserve(48); y -= 9; paragraph(text, 12, bold); }
  function bullets(values: string[]) { for (const text of values) paragraph(`- ${text}`, 10.2, regular, 8); }

  paragraph(identity.fullName, 20, bold);
  paragraph(identity.email);
  if (identity.githubUrl) paragraph(identity.githubUrl);
  if (identity.linkedinUrl) paragraph(identity.linkedinUrl);
  paragraph(resume.target_role, 12, bold);
  heading("Summary"); paragraph(resume.summary);
  const skills = Object.entries(resume.skills_categorized).filter(([, values]) => values.length);
  if (skills.length) { heading("Skills"); for (const [name, values] of skills) paragraph(`${name.charAt(0).toUpperCase()}${name.slice(1)}: ${values.join(", ")}`); }
  if (resume.experience.length) {
    heading("Experience");
    for (const item of resume.experience) { reserve(50); paragraph(`${item.title} | ${item.company}`, 10.5, bold); paragraph(`${item.start_date} - ${item.end_date ?? "Present"}`); bullets(item.bullets); }
  }
  if (resume.selected_github_projects.length) {
    heading("Projects");
    for (const item of resume.selected_github_projects) { reserve(50); paragraph(item.name, 10.5, bold); paragraph(item.url); if (item.technologies.length) paragraph(item.technologies.join(", ")); bullets(item.bullets); }
  }
  if (resume.education.length) {
    heading("Education");
    for (const item of resume.education) { reserve(35); paragraph(`${item.degree} | ${item.institution}`, 10.5, bold); paragraph(`Graduation: ${item.graduation_year}${item.cgpa === undefined ? "" : ` | CGPA: ${item.cgpa}`}`); }
  }
  if (resume.certifications.length) {
    heading("Certifications");
    for (const item of resume.certifications) { reserve(35); paragraph(`${item.name} | ${item.issuer}`, 10.5, bold); paragraph(item.issued_at); if (item.credential_url) paragraph(item.credential_url); }
  }
  return document.save();
}
