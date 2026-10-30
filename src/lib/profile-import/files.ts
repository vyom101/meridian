import { MAX_CV_BYTES, MAX_CV_TEXT } from "./limits";

class CvFileError extends Error {}
const invalid = () => new CvFileError("This file could not be read. Export a fresh PDF or DOCX, or enter your details manually.");

function safeLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || !url.hostname.includes(".")) return null;
    return url.href;
  } catch { return null; }
}

function completeText(body: string, links: Set<string>) {
  // Preserve paragraphs; discard binary/control characters rather than sending them.
  const readable = [...body].filter((char) => char === "\n" || char === "\t" || char.charCodeAt(0) >= 32).join("").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (readable.length < 80 || (readable.match(/\p{L}/gu)?.length ?? 0) < 40) throw new CvFileError("This CV has too little selectable text and may be scanned. Use a text-based PDF or DOCX, or enter your details manually.");
  const text = readable + (links.size ? `\n\nLinks present in the CV:\n${[...links].join("\n")}` : "");
  if (text.length > MAX_CV_TEXT) throw new CvFileError("This CV contains more than 10,000 characters. Use a shorter CV or enter your details manually; nothing was truncated.");
  return text;
}

async function pdfText(bytes: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (typeof window !== "undefined") pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: bytes, verbosity: 0, useWorkerFetch: false, disableFontFace: true, useSystemFonts: false, enableXfa: false, useWasm: false });
  const timer = setTimeout(() => { void task.destroy(); }, 30_000);
  try {
    const doc = await task.promise;
    if (doc.numPages > 10) throw new CvFileError("Use a shorter PDF of up to 10 pages, or enter your details manually.");
    let body = "";
    const links = new Set<string>();
    for (let index = 1; index <= doc.numPages; index++) {
      const page = await doc.getPage(index);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if ("str" in item) body += item.str + (item.hasEOL ? "\n" : " ");
      }
      body += "\n\n";
      if (body.length > MAX_CV_TEXT) throw new CvFileError("This CV contains more than 10,000 characters. Use a shorter PDF; nothing was truncated.");
      // Annotation URLs often carry a profile address hidden behind a text label.
      // Read the address only. Actions, attachments and remote resources are unused.
      for (const annotation of await page.getAnnotations({ intent: "display" })) {
        const link = safeLink(annotation.url);
        if (link) links.add(link);
      }
      page.cleanup();
    }
    return completeText(body, links);
  } catch (error) {
    if (error instanceof CvFileError) throw error;
    if (error instanceof Error && error.name === "PasswordException") throw new CvFileError("This PDF is password-protected. Export an unlocked copy before importing it.");
    throw invalid();
  } finally { clearTimeout(timer); await task.destroy().catch(() => {}); }
}

function xml(bytes: Uint8Array): Document {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new CvFileError("This DOCX contains unsupported XML declarations. Export a fresh DOCX or PDF.");
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagNameNS("*", "parsererror").length) throw invalid();
  return doc;
}

async function docxText(bytes: Uint8Array) {
  const { unzipSync } = await import("fflate");
  try {
    let count = 0, selectedBytes = 0;
    const expectedSizes = new Map<string, number>();
    const parts = unzipSync(bytes, { filter: (entry) => {
      if (++count > 1000) throw new CvFileError("This DOCX is too complex. Export a simpler DOCX or PDF.");
      const selected = entry.name === "[Content_Types].xml" || /^word\/(?:document|header\d+|footer\d+)\.xml$/.test(entry.name) || /^word\/_rels\/(?:document|header\d+|footer\d+)\.xml\.rels$/.test(entry.name);
      if (selected) {
        if (expectedSizes.has(entry.name) || !Number.isSafeInteger(entry.originalSize) || entry.originalSize < 0 || (entry.compression === 0 && entry.size !== entry.originalSize)) throw new CvFileError("This DOCX has invalid archive sizes or duplicate parts. Export a fresh DOCX or PDF.");
        selectedBytes += entry.originalSize;
        if (entry.originalSize > 2 * 1024 * 1024 || selectedBytes > 8 * 1024 * 1024) throw new CvFileError("This DOCX expands to a very large document. Export a simpler DOCX or PDF.");
        expectedSizes.set(entry.name, entry.originalSize);
      }
      return selected;
    } });
    let actualBytes = 0;
    for (const [name, part] of Object.entries(parts)) {
      actualBytes += part.byteLength;
      if (part.byteLength !== expectedSizes.get(name) || part.byteLength > 2 * 1024 * 1024 || actualBytes > 8 * 1024 * 1024) throw new CvFileError("This DOCX has invalid or excessively large archive contents. Export a fresh DOCX or PDF.");
    }
    if (!parts["word/document.xml"] || !parts["[Content_Types].xml"]) throw invalid();
    const types = xml(parts["[Content_Types].xml"]);
    if (![...Array.from(types.getElementsByTagNameNS("*", "Override"))].some((element) => element.getAttribute("PartName") === "/word/document.xml" && element.getAttribute("ContentType") === "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")) throw invalid();
    let body = "";
    const links = new Set<string>();
    for (const name of Object.keys(parts).filter((name) => /^word\/(?:document|header\d+|footer\d+)\.xml$/.test(name)).sort()) {
      const doc = xml(parts[name]);
      const references = new Set<string>();
      function walk(node: Node) {
        if (node.nodeType !== 1) return;
        const element = node as Element;
        if (["del", "delText", "instrText"].includes(element.localName)) return;
        if (element.localName === "t") { body += element.textContent ?? ""; return; }
        if (["br", "tab"].includes(element.localName)) body += "\n";
        if (element.localName === "hyperlink") {
          const id = Array.from(element.attributes).find((attr) => attr.localName === "id")?.value;
          if (id) references.add(id);
        }
        for (const child of Array.from(node.childNodes)) walk(child);
        if (element.localName === "p") body += "\n";
      }
      walk(doc.documentElement);
      const relName = `word/_rels/${name.slice("word/".length)}.rels`;
      if (parts[relName]) {
        const rels = xml(parts[relName]);
        for (const rel of Array.from(rels.getElementsByTagNameNS("*", "Relationship"))) {
          if (references.has(rel.getAttribute("Id") ?? "") && rel.getAttribute("Type")?.endsWith("/hyperlink") && rel.getAttribute("TargetMode") === "External") {
            const link = safeLink(rel.getAttribute("Target"));
            if (link) links.add(link);
          }
        }
      }
    }
    return completeText(body, links);
  } catch (error) { if (error instanceof CvFileError) throw error; throw invalid(); }
}

/** No upload or storage: the browser reads a File and returns bounded plain text. */
export async function extractCvFile(file: File): Promise<string> {
  const format = file.name.toLowerCase().split(".").pop();
  if (format !== "pdf" && format !== "docx") throw new CvFileError("Choose a PDF or DOCX CV. Older .doc files need to be exported first.");
  if (!file.size) throw new CvFileError("This file is empty. Choose your PDF or DOCX CV again.");
  if (file.size > MAX_CV_BYTES) throw new CvFileError("Choose a CV smaller than 5 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX_CV_BYTES) throw new CvFileError("Choose a CV smaller than 5 MB.");
  if (format === "pdf" && new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-") return pdfText(bytes);
  if (format === "docx" && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return docxText(bytes);
  throw invalid();
}
