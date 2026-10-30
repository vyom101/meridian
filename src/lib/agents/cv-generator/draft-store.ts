import { randomUUID } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import * as schema from "../../../db/schema";
import type { ResumeDatabase } from "./store";
import { atsResumeSchema, keywordsSchema } from "./schemas";
import { CvGenerationError } from "./errors";

export const cvDraftEntrySchema = z.strictObject({
  baseKey: z.string().regex(/^[a-f0-9]{64}$/), evidenceKey: z.string().regex(/^[a-f0-9]{64}$/),
  keywords: keywordsSchema.shape.keywords, resume: atsResumeSchema, generatedAt: z.iso.datetime(),sourceOnly:z.boolean().optional(),
});
export type CvDraftEntry = z.infer<typeof cvDraftEntrySchema>;
export type CvDraftStore = {
  claim(studentId:string,jobId:string):Promise<{leaseId:string;entry:unknown}|null>;
  complete(studentId:string,jobId:string,leaseId:string,entry:CvDraftEntry):Promise<boolean>;
  release(studentId:string,jobId:string,leaseId:string):Promise<void>;
};
export function createCvDraftStore(db:ResumeDatabase,{now=()=>new Date()}:{now?:()=>Date}={}):CvDraftStore {
  const {cvDrafts,users,accountAccess,jobs}=schema;
  const ids=(studentId:string,jobId:string)=>{z.uuid().parse(studentId);z.uuid().parse(jobId);return and(eq(cvDrafts.studentId,studentId),eq(cvDrafts.jobId,jobId));};
  async function active(tx:Parameters<Parameters<ResumeDatabase["transaction"]>[0]>[0],studentId:string){
    const [student]=await tx.select({id:users.id}).from(users).innerJoin(accountAccess,eq(accountAccess.userId,users.id)).where(and(eq(users.id,studentId),eq(users.role,"student"),eq(accountAccess.disabled,false))).for("update");
    return Boolean(student);
  }
  return {
    async claim(studentId,jobId){
      const where=ids(studentId,jobId);
      return db.transaction(async tx=>{
        if(!await active(tx,studentId))throw new CvGenerationError("STUDENT_NOT_FOUND","No active student profile is available for this account.");
        const [job]=await tx.select({id:jobs.id}).from(jobs).where(eq(jobs.id,jobId)).limit(1);
        if(!job)throw new CvGenerationError("JOB_NOT_AVAILABLE","The selected role is unavailable.");
        await tx.insert(cvDrafts).values({studentId,jobId}).onConflictDoNothing();
        const [row]=await tx.select().from(cvDrafts).where(where).for("update");
        const time=now();
        if(row.leaseUntil&&row.leaseUntil>time)return null;
        const leaseId=randomUUID();
        await tx.update(cvDrafts).set({leaseId,leaseUntil:new Date(time.getTime()+180_000)}).where(where);
        return {leaseId,entry:row.draft};
      });
    },
    async complete(studentId,jobId,leaseId,entry){
      const where=ids(studentId,jobId);z.uuid().parse(leaseId);const draft=cvDraftEntrySchema.parse(entry);
      return db.transaction(async tx=>{
        if(!await active(tx,studentId))return false;
        const rows=await tx.update(cvDrafts).set({draft,leaseId:null,leaseUntil:null,updatedAt:now()}).where(and(where,eq(cvDrafts.leaseId,leaseId),gt(cvDrafts.leaseUntil,now()))).returning({id:cvDrafts.studentId});
        return rows.length===1;
      });
    },
    async release(studentId,jobId,leaseId){await db.update(cvDrafts).set({leaseId:null,leaseUntil:null}).where(and(ids(studentId,jobId),eq(cvDrafts.leaseId,z.uuid().parse(leaseId))));},
  };
}
