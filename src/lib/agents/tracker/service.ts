import { isDeepStrictEqual } from "node:util";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { gmailMessageSchema, type GmailMessage } from "../../gmail/client";
import { TrackerError } from "./errors";
import { personalEvidence, sharedStages } from "./stage-evidence";
import { classifierExcerpt, mayBeRecruitment } from "./excerpt";
import { classificationSchema, stageUpdateSchema, type StageUpdate, type TrackerClassification, type TrackerResult } from "./schemas";
export type TrackerModel = { classify(message: GmailMessage): Promise<unknown>; upsert(update: StageUpdate, handler: (value: unknown) => Promise<TrackerResult>): Promise<void> };
const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();
const stageEvidence: Record<StageUpdate["new_stage"], RegExp> = {
  applied: /\b(application|applied|applying|confirmation|submitted)\b/i,
  ...sharedStages,
  rejected: /\b(unfortunately|not moving forward|not selected|reject(?:ed|ion)?|unsuccessful)\b/i,
};
function contains(text: string, term: string) {
  return new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i").test(text);
}
export function createTrackerService({ model, store }: { model: TrackerModel; store: { apply(value: unknown): Promise<TrackerResult> } }) {
  return {
    async processMessage(studentId: string, leaseId: string, value: GmailMessage): Promise<TrackerResult> {
      type MailEvent = { studentId: string; leaseId: string; messageId: string; threadId: string; receivedAt: Date };
      const State = Annotation.Root({
        studentId: Annotation<string>(), leaseId: Annotation<string>(), value: Annotation<GmailMessage>(),
        message: Annotation<GmailMessage>(), event: Annotation<MailEvent>(),
        classification: Annotation<TrackerClassification>(), update: Annotation<StageUpdate>(), result: Annotation<TrackerResult>(),
      });
      // Each invocation owns its mailbox data and bound tool closure; no checkpointer retains it.
      const graph = new StateGraph(State)
        .addNode("validate_event", (state) => {
          z.uuid().parse(state.studentId); z.uuid().parse(state.leaseId);
          const message = gmailMessageSchema.parse(state.value);
          return { message, event: { studentId: state.studentId, leaseId: state.leaseId, messageId: message.id, threadId: message.threadId, receivedAt: message.receivedAt } };
        })
        .addNode("classify", async (state) => {
          const parsed = classificationSchema.safeParse(await model.classify(state.message));
          if (!parsed.success) throw new TrackerError("INVALID_TRACKER_CLASSIFICATION", "The model did not return a valid email classification.");
          return { classification: parsed.data };
        })
        .addNode("record_ignored", async (state) => ({ result: await store.apply({ ...state.event, update: null }) }))
        .addNode("record_review", async (state) => {
          const c=state.classification;
          const reviewReason=!c.company_name?"missing_company":!c.role_title?"missing_role":!c.new_stage?"missing_stage":"incomplete_evidence";
          return { result: await store.apply({ ...state.event, update: null, review: true, reviewReason }) };
        })
        .addNode("verify_evidence", (state) => {
          const { company_name, role_title, new_stage, company_evidence, role_evidence, stage_evidence } = state.classification;
          if (!company_name || !role_title || !new_stage || !company_evidence || !role_evidence || !stage_evidence) throw new TrackerError("INVALID_TRACKER_CLASSIFICATION", "The classification is missing recruitment evidence.");
          const source = normalize(`${state.message.subject}\n${state.message.from}\n${state.message.body}`);
          if ([company_evidence, role_evidence, stage_evidence].some((quote) => !source.includes(normalize(quote))) || !contains(normalize(company_evidence), normalize(company_name)) || !contains(normalize(role_evidence), normalize(role_title)) || !stageEvidence[new_stage].test(stage_evidence)) {
            throw new TrackerError("UNSUPPORTED_CLASSIFICATION", "The proposed stage update is not supported by the email evidence.");
          }
          // A final selection must speak to this student; a public "selected candidates" list does not.
          if (new_stage === "offer_received" && !personalEvidence.test(`${state.message.subject} ${classifierExcerpt(state.message.body)}`)) throw new TrackerError("UNSUPPORTED_CLASSIFICATION", "The selection email does not address the student's own candidacy.");
          return { update: { student_id: state.studentId, company_name, role_title, new_stage, reason: `Detected ${new_stage} via Gmail on ${state.message.receivedAt.toISOString().slice(0, 10)} (message ${state.message.id}).`, gmail_thread_id: state.message.threadId } };
        })
        .addNode("stage_tool", async (state) => {
          let operation: Promise<TrackerResult> | undefined;
          await model.upsert(state.update, async (value) => {
            const args = stageUpdateSchema.safeParse(value);
            if (!args.success || !isDeepStrictEqual(args.data, state.update)) throw new TrackerError("FORBIDDEN_TRACKER_UPDATE", "The stage tool is bound to the verified email classification.");
            operation ??= store.apply({ ...state.event, update: args.data });
            return operation;
          });
          if (!operation) throw new TrackerError("MISSING_TRACKER_TOOL", "The agent did not call the required stage update tool.");
          return { result: await operation };
        })
        .addEdge(START, "validate_event")
        .addConditionalEdges("validate_event", (state) => state.message.labels.some((label) => ["SENT", "DRAFT", "SPAM", "TRASH"].includes(label)) || !mayBeRecruitment(state.message) ? "record_ignored" : "classify", ["record_ignored", "classify"])
        .addConditionalEdges("classify", (state) => {
          const c = state.classification;
          if (!c.is_recruitment_related) return "record_ignored";
          return c.company_name && c.role_title && c.new_stage && c.company_evidence && c.role_evidence && c.stage_evidence ? "verify_evidence" : "record_review";
        }, ["record_ignored", "record_review", "verify_evidence"])
        .addEdge("verify_evidence", "stage_tool")
        .addEdge("stage_tool", END).addEdge("record_ignored", END).addEdge("record_review", END)
        .compile();
      const output = await graph.invoke({ studentId, leaseId, value }, { recursionLimit: 8 });
      return output.result;
    },
  };
}
export type TrackerService = ReturnType<typeof createTrackerService>;
