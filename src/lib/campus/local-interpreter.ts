import { DashboardError } from "../dashboard/read-model";
import type { CampusCandidates } from "./proposals";

const fail = () => new DashboardError("CAMPUS_PROPOSAL_DETAILS", "Name one saved company, college or drive and specify the change. For a milestone, add a factual note using ‘note: …’.", 400);
const norm = (value: string) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
function includesName(text: string, name: string) {
  const escaped = norm(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return name.trim().length >= 2 && new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, "u").test(norm(text));
}
function oneTarget<T>(text: string, rows: T[], names: (row: T) => string[]) {
  const ranked = rows.map((row) => ({ row, score: names(row).filter((name) => includesName(text, name)).reduce((sum, name) => sum + norm(name).length, 0) })).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score);
  if (!ranked.length || ranked.length > 1 && ranked[0].score === ranked[1].score) throw fail();
  return ranked[0].row;
}

const aliases: Record<string, string> = {
  "title": "title", "role": "title", "description": "description", "job description": "description", "location": "location", "work policy": "workPolicy", "status": "status", "stage": "stage", "description source": "descriptionOrigin", "source url": "sourceUrl", "source note": "sourceNote", "application url": "applicationUrl", "apply url": "applicationUrl", "application instructions": "applicationInstructions", "drive date": "scheduledAt", "deadline": "applicationDeadline", "time zone": "timeZone", "minimum cgpa": "minCgpa", "graduation years": "graduationYears", "eligibility": "eligibilityNotes", "note": "appendNote", "notes": "appendNote",
};
type Change = { field: string; value: string };

/** Local, bounded interpretation: only text explicitly supplied by the user is used. */
export function interpretCampusLocally(text: string, role: "tpo" | "company", candidates: CampusCandidates) {
  const sections = text.split(/[;\n]/);
  const command = sections[0].trim();
  if (/\b(?:not|don't|never|cannot|can't)\b|don’t|can’t/i.test(command)) throw fail();
  const operation = command.replace(/^(?:(?:please|kindly)\s+|(?:can|could|would)\s+you\s+|i(?:'d| would)\s+like\s+to\s+)+/i, "");
  const create = /\b(?:create|add|start)\b[^;\n]*\b(?:drives?|relationships?|outreach|partnerships?)\b/i.test(command)
    && !/\b(?:create|add|start)\s+(?:a\s+|an\s+|a\s+new\s+)?note\b/i.test(command);
  const drive = /\b(?:drive|drives)\b/i.test(command) && !/\b(?:relationship|outreach|partnership)\b/i.test(command);
  const action = drive ? create ? "create_drive" : "update_drive" : create ? "create_outreach" : "update_outreach";
  if (role === "company" && action !== "update_outreach") throw new DashboardError("CAMPUS_FORBIDDEN", "Only the placement team can create or edit campus drives and new relationships.", 403);
  const target = action === "create_drive" || action === "create_outreach"
    ? oneTarget(command, candidates.companies, (row) => [row.name])
    : action === "update_drive" ? oneTarget(command, candidates.drives, (row) => [row.title, row.companyName])
      : oneTarget(command, candidates.outreach, (row) => [row.companyName, row.collegeName]);
  const targetNames = "name" in target ? [target.name] : "title" in target ? [target.title, target.companyName] : [target.companyName, target.collegeName];
  let instruction = norm(command);
  for (const name of targetNames.sort((a, b) => b.length - a.length)) {
    const escaped = norm(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    instruction = instruction.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, "gu"), "$1[target]");
  }
  const changes: Change[] = [];
  const add = (field: string, value: string) => { if (!changes.some((item) => item.field === field)) changes.push({ field, value: value.trim() }); };
  for (const section of sections) {
    const match = section.trim().match(/^([a-z ]{2,40})\s*:\s*(.*)$/i);
    if (match && aliases[norm(match[1])]) add(aliases[norm(match[1])], match[2]);
  }
  if (drive) {
    if (!changes.some((item) => item.field === "status")) {
      if (/^close\b/i.test(operation)) add("status", "closed");
      else if (/^cancel\b/i.test(operation)) add("status", "cancelled");
      else if (/^complete\b/i.test(operation)) add("status", "completed");
      else if (/^(?:open|reopen)\b/i.test(operation)) add("status", "open");
    }
    const deadline = text.match(/\b(?:deadline)\s+(?:to|at|on)\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))/i)?.[1];
    if (deadline) add("applicationDeadline", deadline);
  } else {
    if (/\b(?:mark|set|move|advance|update|record)\b/i.test(command)) {
      if (/\bcontacted\b/i.test(instruction)) add("stage", "contacted");
      else if (/\b(?:jd|job description)\s+(?:was\s+)?shared\b/i.test(instruction)) add("stage", "jd_shared");
      else if (/\bdates?\s+(?:were\s+)?finali[sz]ed\b/i.test(instruction)) add("stage", "dates_finalized");
      else if (/\bdrive\s+(?:was\s+)?completed\b/i.test(instruction)) add("stage", "drive_completed");
    }
    if (!changes.some((item) => item.field === "appendNote")) {
      const note = sections.slice(1).map((value) => value.trim()).find((value) => value && !value.includes(":"));
      if (note) add("appendNote", note);
    }
    if (/^(?:remove|clear)\s+(?:the\s+)?(?:primary\s+)?contact\b/i.test(operation)) add("primaryContactId", "");
    const requestedContact = text.match(/(?:^|[;\n])\s*contact\s*:\s*([^;\n]+)/i)?.[1];
    if (requestedContact) {
      const contact = oneTarget(requestedContact, candidates.contacts, (row) => [row.name]);
      add("primaryContactId", contact.id);
    }
  }
  if (!changes.length && action !== "create_outreach") throw fail();
  return { action, targetId: target.id, changes };
}
