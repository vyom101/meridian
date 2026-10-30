import { and,asc,desc,eq,exists,inArray } from "drizzle-orm";
import type { PgDatabase,PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../../db/schema";
import type { WorkspaceActor } from "../workspace/schemas";
import { DashboardError,submittedApplicationStages } from "../dashboard/read-model";
import { createDashboardStore } from "../dashboard/store";
import { createCampusStore } from "../campus/store";
import { sameAlumniCollege } from "../agents/scout/college";
import { publicSourceUrlSchema } from "../workspace/schemas";
import type { IntelligenceInput,IntelligenceLead } from "./engine";

type Database=PgDatabase<PgQueryResultHKT,typeof schema>;
const {users,accountAccess,applications,jobs,applicationStageEvents,scoutEvidence}=schema;
export function createPlacementIntelligenceStore(db:Database) {
  async function owner(actor:WorkspaceActor) {
    if(actor.role!=="tpo"&&actor.role!=="company")throw new DashboardError("INTELLIGENCE_FORBIDDEN","Open your placement or company workspace for pipeline insights.",403);
    const [row]=await db.select({role:users.role,collegeName:users.collegeName,companyId:accountAccess.companyId}).from(users).innerJoin(accountAccess,eq(accountAccess.userId,users.id)).where(and(eq(users.id,actor.userId),eq(accountAccess.disabled,false)));
    if(!row||(row.role==="company_rep"?"company":row.role)!==actor.role||actor.role==="company"&&!row.companyId)throw new DashboardError("INTELLIGENCE_FORBIDDEN","This workspace is no longer available for your account.",403);
    return row;
  }
  return {async read(actor:WorkspaceActor):Promise<IntelligenceInput> {
    const account=await owner(actor);
    const [snapshot,campus]=await Promise.all([createDashboardStore(db).load({userId:actor.userId,...(account.companyId?{companyId:account.companyId}:{})},actor.role as "tpo"|"company"),createCampusStore(db).readWorkspace(actor)]);
    const selected=[...snapshot.applications].sort((a,b)=>(b.updatedAt??"").localeCompare(a.updatedAt??"")||a.id.localeCompare(b.id)).slice(0,500);
    const ids=selected.map((row)=>row.id);
    const events=ids.length?await db.select({applicationId:applicationStageEvents.applicationId,sequence:applicationStageEvents.sequence,fromStage:applicationStageEvents.fromStage,toStage:applicationStageEvents.toStage,source:applicationStageEvents.source,occurredAt:applicationStageEvents.occurredAt}).from(applicationStageEvents).where(inArray(applicationStageEvents.applicationId,ids)).orderBy(asc(applicationStageEvents.sequence)).limit(20_001):[];
    const leads:IntelligenceLead[]=[];
    if(actor.role==="tpo") {
      const contacted=new Set(snapshot.outreach.map((row)=>row.companyId));
      const companies=snapshot.companies.filter((row)=>row.domain&&!contacted.has(row.id)).slice(0,50);
      const alumni=snapshot.contacts.filter((row)=>row.isAlumni&&row.companyId&&!contacted.has(row.companyId)&&["vp","cxo"].includes(row.seniorityLevel??"")&&sameAlumniCollege(row.alumniCollegeName??"",account.collegeName)).slice(0,50);
      const companyIds=[...new Set([...companies.map((row)=>row.id),...alumni.map((row)=>row.companyId!)])];
      const sources=companyIds.length?await db.select({companyId:scoutEvidence.companyId,contactId:scoutEvidence.contactId,url:scoutEvidence.sourceUrl,checkedAt:scoutEvidence.lastVerifiedAt}).from(scoutEvidence).where(inArray(scoutEvidence.companyId,companyIds)).orderBy(desc(scoutEvidence.lastVerifiedAt)).limit(250):[];
      for(const company of companies) {
        const href=`https://${company.domain}`;
        if(!publicSourceUrlSchema.safeParse(href).success)continue;
        const provenance=sources.filter((row)=>row.companyId===company.id&&!row.contactId).slice(0,5).map((row)=>({url:row.url,checkedAt:row.checkedAt.toISOString()}));
        if(provenance.length)leads.push({id:company.id,companyId:company.id,kind:"company",name:company.name,detail:"A sourced company in the shared data lake has no recorded outreach relationship with your college. Review its current hiring and published contact details before starting a conversation.",href,sources:provenance});
      }
      for(const person of alumni) {
        if(!publicSourceUrlSchema.safeParse(person.linkedinUrl).success)continue;
        const provenance=sources.filter((row)=>row.contactId===person.id).slice(0,5).map((row)=>({url:row.url,checkedAt:row.checkedAt.toISOString()}));
        if(provenance.length)leads.push({id:person.id,companyId:person.companyId!,kind:"alumni",name:person.fullName,detail:`${person.jobTitle} · ${person.companyName}. Published alumni evidence: ${person.alumniCollegeName}. No company relationship is recorded for your college; willingness to refer has not been established.`,href:person.linkedinUrl,sources:provenance});
      }
      leads.sort((a,b)=>(b.sources[0]?.checkedAt??"").localeCompare(a.sources[0]?.checkedAt??""));
    }
    // An account can move between otherwise valid workspaces during these reads.
    // Recheck the identity and every contributing private record, including
    // applications outside the history cap that still contribute to coverage.
    const changed=()=>new DashboardError("INTELLIGENCE_FORBIDDEN","Workspace access changed while insights were loading. Refresh your assigned workspace.",403);
    const fresh=await owner(actor);
    if(fresh.collegeName!==account.collegeName||fresh.companyId!==account.companyId)throw changed();
    const sharedCollege=and(
      eq(users.role,"student"),eq(users.collegeName,account.collegeName),
      exists(db.select({id:accountAccess.userId}).from(accountAccess).where(and(
        eq(accountAccess.userId,users.id),eq(accountAccess.collegeSharing,true),eq(accountAccess.disabled,false),
      ))),
    );
    const companySubmission=and(eq(jobs.companyId,account.companyId!),inArray(applications.stage,submittedApplicationStages));
    const studentScope=actor.role==="tpo"?sharedCollege:and(
      eq(users.role,"student"),exists(db.select({id:applications.id}).from(applications)
        .innerJoin(jobs,eq(jobs.id,applications.jobId))
        .where(and(eq(applications.studentId,users.id),companySubmission))),
    );
    const studentIds=snapshot.students.map((row)=>row.id),applicationIds=snapshot.applications.map((row)=>row.id);
    const [visibleStudents,visibleApplications]=await Promise.all([
      studentIds.length?db.select({id:users.id}).from(users)
        .where(and(inArray(users.id,studentIds),studentScope)):[],
      applicationIds.length?db.select({id:applications.id}).from(applications)
        .innerJoin(users,eq(users.id,applications.studentId)).leftJoin(jobs,eq(jobs.id,applications.jobId))
        .where(and(inArray(applications.id,applicationIds),actor.role==="tpo"?sharedCollege:companySubmission)):[],
    ]);
    if(visibleStudents.length!==studentIds.length||visibleApplications.length!==applicationIds.length)throw changed();
    const final=await owner(actor);
    if(final.collegeName!==account.collegeName||final.companyId!==account.companyId)throw changed();
    return {role:actor.role as "tpo"|"company",collegeName:account.collegeName,
      applications:selected.map(({id,studentId,jobId,jobTitle,companyId,companyName,stage,updatedAt})=>({id,studentId,jobId,jobTitle,companyId,companyName,stage,updatedAt})),
      students:snapshot.students.map(({id,collegeName,cgpa,graduationYear})=>({id,collegeName,cgpa,graduationYear})),
      events:events.length>20_000?[]:events.map((row)=>({...row,occurredAt:row.occurredAt.toISOString()})),drives:campus.drives,leads,
      totalApplications:snapshot.applications.length,limited:snapshot.applications.length>selected.length||events.length>20_000};
  }};
}
