import { createHash } from "node:crypto";
import { ScoutError } from "./errors";
import { publicSourceUrl, validateDiscoveryBatch } from "./evidence";
import { groundDiscoveryCompanies } from "./company-grounding";
import { discoveryBatchSchema, sourceDocumentSchema, type ScoutDiscoveryBatch, type ScoutSource } from "./schemas";

export type UnverifiedScoutLead = { id: string; title: string; source_url: string; excerpt: string; reason: string };
export const isUnverifiedEvidence = (error: unknown) => error instanceof ScoutError && error.code === "SCOUT_INVALID_EVIDENCE";
export const canShowSourceLeads = (error: unknown) => error instanceof ScoutError && ["SCOUT_INVALID_EVIDENCE", "SCOUT_MODEL_INVALID", "SCOUT_MODEL_INCOMPLETE"].includes(error.code);

export async function reviewPublicDiscovery(operation: () => Promise<unknown>, sources: ScoutSource[]) {
  try { return { ...reviewDiscovery(await operation(), sources), stopReview: false }; }
  catch (error) {
    if (!canShowSourceLeads(error)) throw error;
    return { batch: { companies: [], contacts: [] } as ScoutDiscoveryBatch, unverifiedLeads: unverifiedSourceLeads(sources), stopReview: !isUnverifiedEvidence(error) };
  }
}

/** Actual retrieved pages only; model-proposed emails and URLs never become actions. */
export function unverifiedSourceLeads(sources: ScoutSource[]): UnverifiedScoutLead[] {
  return mergeUnverifiedLeads(sources.flatMap((value) => {
    const parsed = sourceDocumentSchema.safeParse(value);
    if (!parsed.success) return [];
    try {
      const source = parsed.data, url = publicSourceUrl(source.url);
      return [{ id: `web:${createHash("sha256").update(url).digest("hex").slice(0, 16)}`, source_url: url,
        title: source.title.trim().slice(0, 200) || new URL(url).hostname,
        excerpt: source.content.replace(/\s+/g, " ").trim().slice(0, 800),
        reason: "Requested criteria and contact details have not been verified. Check this source before using them." }];
    } catch { return []; }
  }));
}
export function mergeUnverifiedLeads(...groups: UnverifiedScoutLead[][]): UnverifiedScoutLead[] {
  return [...new Map(groups.flat().map((lead) => [lead.source_url, lead])).values()].slice(0, 20);
}

/** Save independently valid records and return uncertain source pages separately. */
export function reviewDiscovery(value: unknown, sources: ScoutSource[]): { batch: ScoutDiscoveryBatch; unverifiedLeads: UnverifiedScoutLead[] } {
  try { return { batch: groundDiscoveryCompanies(value, sources), unverifiedLeads: [] }; }
  catch (error) { if (!isUnverifiedEvidence(error)) throw error; }
  const parsed = discoveryBatchSchema.safeParse(value);
  if (!parsed.success) return { batch: { companies: [], contacts: [] }, unverifiedLeads: unverifiedSourceLeads(sources) };
  const companies: ScoutDiscoveryBatch["companies"] = [];
  for (const company of parsed.data.companies) {
    try { companies.push(...groundDiscoveryCompanies({ companies: [company], contacts: [] }, sources).companies); }
    catch (error) { if (!isUnverifiedEvidence(error)) throw error; }
  }
  const contacts: ScoutDiscoveryBatch["contacts"] = [];
  for (const contact of parsed.data.contacts) {
    try { contacts.push(...validateDiscoveryBatch({ companies, contacts: [contact] }, sources).contacts); }
    catch (error) { if (!isUnverifiedEvidence(error)) throw error; }
  }
  return { batch: validateDiscoveryBatch({ companies, contacts }, sources), unverifiedLeads: unverifiedSourceLeads(sources) };
}
