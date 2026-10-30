import { DOMParser } from "@xmldom/xmldom";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractCvFile } from "../src/lib/profile-import/files";
import { cvText } from "./fixtures/profile-import";

afterEach(() => vi.unstubAllGlobals());
function wordFile(text: string, extra: Record<string, Uint8Array> = {}) {
  const paragraphs = text.split("\n").map((line) => `<w:p><w:r><w:t>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</w:t></w:r></w:p>`).join("");
  return new File([zipSync({ "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    "word/document.xml": strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs}</w:body></w:document>`), ...extra })], "resume.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

describe("local CV file extraction", () => {
  it("reads a real PDF's text and hidden profile hyperlinks without fetching remote resources", async () => {
    vi.stubGlobal("fetch", () => { throw new Error("Remote file access is forbidden."); });
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    page.drawText(cvText.replace("https://github.com/asha-rao", "GitHub profile"), { x: 30, y: 800, size: 11, lineHeight: 16 });
    const link = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [30, 760, 120, 780], A: { Type: "Action", S: "URI", URI: PDFString.of("https://github.com/asha-rao") } }));
    page.node.set(PDFName.of("Annots"), doc.context.obj([link]));
    const extracted = await extractCvFile(new File([new Uint8Array(await doc.save()).buffer], "resume.pdf", { type: "application/pdf" }));
    expect(extracted).toContain("Asha Rao");
    expect(extracted).toContain("Acme Labs");
    expect(extracted).toContain("https://github.com/asha-rao");
    expect(extracted).not.toContain("%PDF");
  });

  it("reads a real DOCX archive's paragraphs, including dates and skills", async () => {
    vi.stubGlobal("DOMParser", DOMParser);
    const extracted = await extractCvFile(wordFile(cvText));
    expect(extracted).toContain("Example Institute of Technology");
    expect(extracted).toContain("June 2025");
    expect(extracted).toContain("TypeScript, React, PostgreSQL");
  });

  it("includes referenced DOCX hyperlinks but excludes unreferenced or unsafe relationship targets", async () => {
    vi.stubGlobal("DOMParser", DOMParser);
    const file = wordFile(cvText.replace("https://github.com/asha-rao", "GitHub"), {
      "word/document.xml": strToU8(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>${cvText.replace("https://github.com/asha-rao", "GitHub")}</w:t></w:r><w:hyperlink r:id="used"><w:r><w:t>GitHub</w:t></w:r></w:hyperlink></w:p></w:body></w:document>`),
      "word/_rels/document.xml.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="used" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" TargetMode="External" Target="https://github.com/asha-rao"/><Relationship Id="unused" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" TargetMode="External" Target="https://github.com/unrelated"/></Relationships>'),
    });
    const extracted = await extractCvFile(file);
    expect(extracted).toContain("https://github.com/asha-rao");
    expect(extracted).not.toContain("https://github.com/unrelated");
  });

  it("rejects unsupported, disguised, empty and oversized files before parsing", async () => {
    for (const file of [new File(["text"], "resume.doc"), new File(["not a pdf"], "resume.pdf"), new File([], "resume.docx"), new File([new Uint8Array(5 * 1024 * 1024 + 1)], "resume.pdf")]) {
      await expect(extractCvFile(file)).rejects.toThrow(/PDF|DOCX|5 MB|empty/i);
    }
  });

  it("reports image-only PDFs instead of silently sending blank text to AI", async () => {
    const doc = await PDFDocument.create(); doc.addPage();
    await expect(extractCvFile(new File([new Uint8Array(await doc.save()).buffer], "scan.pdf"))).rejects.toThrow(/scanned|selectable text/i);
  });

  it("rejects oversized DOCX expansion and XML entity declarations", async () => {
    vi.stubGlobal("DOMParser", DOMParser);
    await expect(extractCvFile(wordFile(cvText, { "word/document.xml": strToU8("x".repeat(2 * 1024 * 1024 + 1)) }))).rejects.toThrow(/large|complex/i);
    await expect(extractCvFile(wordFile(cvText, { "word/document.xml": strToU8('<!DOCTYPE x [<!ENTITY secret SYSTEM "file:///private">]><document>&secret;</document>') }))).rejects.toThrow(/DOCX|XML/i);
  });

  it("refuses long CVs instead of silently truncating important facts", async () => {
    vi.stubGlobal("DOMParser", DOMParser);
    await expect(extractCvFile(wordFile("Experience and education\n".repeat(600)))).rejects.toThrow(/10,000|shorter/i);
  });

  it("rejects a stored DOCX entry whose declared expansion size disagrees with its actual size", async () => {
    vi.stubGlobal("DOMParser", DOMParser);
    const bytes = zipSync({ "[Content_Types].xml": strToU8('<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
      "word/document.xml": [strToU8(`<document><p><t>${cvText}</t></p>${" ".repeat(2 * 1024 * 1024)}</document>`), { level: 0 }] });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let offset = 0; offset < bytes.length - 46; offset++) {
      if (view.getUint32(offset, true) === 0x02014b50) {
        const nameLength = view.getUint16(offset + 28, true);
        const name = new TextDecoder().decode(bytes.slice(offset + 46, offset + 46 + nameLength));
        if (name === "word/document.xml") view.setUint32(offset + 24, 1, true);
      }
    }
    await expect(extractCvFile(new File([bytes], "forged.docx"))).rejects.toThrow(/large|invalid|DOCX|complex/i);
  });
});
