import { and,eq,ne } from "drizzle-orm";
import type { PgDatabase,PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import * as schema from "../../db/schema";
import { TrackerError } from "../agents/tracker/errors";
import { DashboardError } from "../dashboard/read-model";
import { createWorkspaceStore } from "../workspace/store";
import { stageLabels } from "../dashboard/presentation";
import { gmailResolutionSchema,type GmailResolutionResult } from "./resolution-contracts";

type Database=PgDatabase<PgQueryResultHKT,typeof schema>;
const {users,accountAccess,gmailMailboxes,gmailReceipts,applications,jobs,companies}=schema;
export function createGmailResolutionStore(db:Database) {
  return {async resolve(studentId:string,value:unknown):Promise<GmailResolutionResult>{
    z.uuid().parse(studentId);
    const input=gmailResolutionSchema.parse(value);
    return db.transaction(async(tx)=>{
      const [student]=await tx.select({role:users.role,disabled:accountAccess.disabled}).from(users).innerJoin(accountAccess,eq(accountAccess.userId,users.id)).where(eq(users.id,studentId)).for("update");
      if(student?.role!=="student"||student.disabled)throw new DashboardError("WORKSPACE_FORBIDDEN","An active student account is required.",403);
      const [mailbox]=await tx.select({leaseUntil:gmailMailboxes.leaseUntil}).from(gmailMailboxes).where(eq(gmailMailboxes.studentId,studentId)).for("update");
      if(mailbox?.leaseUntil&&mailbox.leaseUntil>new Date())throw new TrackerError("GMAIL_BUSY","An inbox check is running. Your choices are kept; wait briefly, then save the review again.");
      const [receipt]=await tx.select().from(gmailReceipts).where(and(eq(gmailReceipts.studentId,studentId),eq(gmailReceipts.messageId,input.messageId))).for("update");
      if(!receipt)throw new TrackerError("GMAIL_REVIEW_NOT_FOUND","This email is unavailable for your account.");
      if(receipt.outcome!=="needs_review")return {outcome:receipt.outcome,applicationId:receipt.applicationId,notification:receipt.notification,duplicate:true};
      let applicationId:string|null=null;
      let detail=input.choice==="announcement"?"Marked as a hiring announcement. No application stage was changed.":"Marked as not an application update. No application stage was changed.";
      if(input.choice==="application") {
        const [owned]=await tx.select({application:applications,role:jobs.title,company:companies.name}).from(applications).innerJoin(jobs,eq(jobs.id,applications.jobId)).leftJoin(companies,eq(companies.id,jobs.companyId)).where(and(eq(applications.id,input.applicationId),eq(applications.studentId,studentId))).for("update",{of:applications});
        if(!owned)throw new DashboardError("APPLICATION_NOT_FOUND","Choose one of your saved applications.",404);
        const previous=owned.application;
        const currentStage=previous.stage??"saved";
        if(input.stage!==null&&input.stage!==currentStage&&(currentStage!==input.expectedStage||(previous.updatedAt?.getTime()??null)!==(input.expectedUpdatedAt?Date.parse(input.expectedUpdatedAt):null)))throw new DashboardError("GMAIL_RESOLUTION_CONFLICT","This application's stage changed while you were reviewing. Reselect the application to see its current stage, then confirm again.",409);
        const conflicts=await tx.select({id:applications.id}).from(applications).where(and(eq(applications.studentId,studentId),eq(applications.gmailThreadId,receipt.threadId),ne(applications.id,input.applicationId))).limit(1);
        if(conflicts.length)throw new DashboardError("GMAIL_RESOLUTION_THREAD_CONFLICT","This conversation is already linked to another application. Review that application before linking it here.",409);
        // Reuse the existing manual mutation and its campus eligibility checks
        // inside this transaction. Its history is human-sourced, never AI-sourced.
        if(input.stage!==null&&input.stage!==currentStage)await createWorkspaceStore(tx).updateApplication({userId:studentId,role:"student"},input.applicationId,{stage:input.stage});
        if(!previous.gmailThreadId)await tx.update(applications).set({gmailThreadId:receipt.threadId}).where(and(eq(applications.id,input.applicationId),eq(applications.studentId,studentId)));
        applicationId=input.applicationId;
        const resultingStage=input.stage??currentStage;
        detail=`Linked to ${owned.role}${owned.company?` at ${owned.company}`:""}. ${input.stage!==null&&input.stage!==currentStage?"You confirmed":"Kept"} stage: ${stageLabels[resultingStage]}.${previous.gmailThreadId&&previous.gmailThreadId!==receipt.threadId?" The application's existing conversation link was kept.":""}`;
      }
      const notification=`Reviewed by you: ${detail}${input.note?` Your note: ${input.note}`:""}`;
      await tx.update(gmailReceipts).set({outcome:"resolved",applicationId,notification}).where(and(eq(gmailReceipts.studentId,studentId),eq(gmailReceipts.messageId,input.messageId)));
      return {outcome:"resolved",applicationId,notification,duplicate:false};
    });
  }};
}
