import { createHash } from "node:crypto";
import { MODEL_KEY } from "./embeddings";

export type SharedProject = { name: string; description: string; technologies: string[]; url: string };
export type CandidateEvidence = { skills: string[]; projects: SharedProject[] };
export type EmbeddingDocument = { text: string; fingerprint: string; limited: boolean };
const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim();
export function embeddingFingerprint(text: string, modelKey = MODEL_KEY) {
  return createHash("sha256").update(`${modelKey}\n${text}`).digest("hex");
}
function document(parts: string[]): EmbeddingDocument {
  const text = parts.map(normalize).filter(Boolean).join("\n");
  const bounded = text.slice(0, 12_000);
  return { text: bounded, fingerprint: embeddingFingerprint(bounded), limited: text.length > bounded.length };
}
export function candidateDocument(candidate: CandidateEvidence): EmbeddingDocument {
  return document([
    candidate.skills.length ? `Skills: ${candidate.skills.join(", ")}` : "",
    ...candidate.projects.slice(0, 12).map((project) => `Project: ${project.name}. ${project.description} Technologies: ${project.technologies.join(", ")}`),
  ]);
}
export function jobDocument(job: { title: string; description: string }): EmbeddingDocument {
  return document([`Role: ${job.title}`, job.description]);
}
