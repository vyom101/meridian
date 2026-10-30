import { and, asc, cosineDistance, eq, exists, gte, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../../db/schema";
import { repositorySummarySchema,repositorySummaryProjection } from "../github/summary";
import { DashboardError } from "../dashboard/read-model";
import { submittedApplicationStages } from "../dashboard/read-model";
import { canonicalTechnology } from "../github/evidence";
import type { WorkspaceActor } from "../workspace/schemas";
import { candidateDocument, jobDocument, type EmbeddingDocument, type SharedProject } from "./documents";
import { MODEL_KEY, NATIVE_DIMENSIONS, STORED_DIMENSIONS, normalizeEmbedding, toStoredEmbedding, type EmbeddingOutput } from "./embeddings";
import type { CandidateMatchRequest } from "./schemas";
import { companyJobScope } from "../jobs/company-scope";

type Database = PgDatabase<PgQueryResultHKT, typeof schema>;
type Reader = Pick<Database, "select">;
const { users, accountAccess, jobs, jobSources, campusDrives, applications, profileEmbeddingMetadata, jobEmbeddingMetadata } = schema;
type Metadata = typeof jobEmbeddingMetadata.$inferSelect | typeof profileEmbeddingMetadata.$inferSelect | null;
export type CachedVector = { vector: number[]; inputLimited: boolean };
export type MatchCandidate = { id: string; fullName: string; collegeName: string; cgpa: number | null; skills: string[]; projects: SharedProject[]; document: EmbeddingDocument; cache: CachedVector | null; eligibilityNotes: string[] };
export type MatchingScope = { job: { id: string; title: string; description: string; keywords: string[]; document: EmbeddingDocument; cache: CachedVector | null }; candidates: MatchCandidate[]; total: number; scanned: number };
const forbidden = () => new DashboardError("MATCH_FORBIDDEN", "Candidate matching requires your assigned placement or company workspace.", 403);

async function actorRow(db: Reader, actor: WorkspaceActor, lock = false) {
  if (!["tpo", "company"].includes(actor.role)) throw forbidden();
  const query = db.select({ id: users.id, role: users.role, collegeName: users.collegeName, companyId: accountAccess.companyId }).from(users).innerJoin(accountAccess, eq(accountAccess.userId, users.id)).where(and(eq(users.id, actor.userId), eq(accountAccess.disabled, false)));
  const [row] = await (lock ? query.for("share") : query);
  if (!row || (row.role === "company_rep" ? "company" : row.role) !== actor.role || actor.role === "company" && !row.companyId || actor.role === "tpo" && !row.collegeName.trim()) throw forbidden();
  const companyQuery = row.companyId ? db.select({ domain: schema.companies.domain }).from(schema.companies).where(eq(schema.companies.id, row.companyId)) : null;
  const [company] = companyQuery ? await (lock ? companyQuery.for("share") : companyQuery) : [];
  if (actor.role === "company" && !company) throw forbidden();
  return { ...row, companyDomain: company?.domain ?? null };
}
function cache(vector: number[] | null, meta: Metadata, document: EmbeddingDocument): CachedVector | null {
  if (!vector || !meta || meta.modelKey !== MODEL_KEY || meta.fingerprint !== document.fingerprint || meta.nativeDimensions !== NATIVE_DIMENSIONS || meta.storageDimensions !== STORED_DIMENSIONS || vector.length !== STORED_DIMENSIONS || vector.slice(NATIVE_DIMENSIONS).some((value) => value !== 0)) return null;
  try { normalizeEmbedding(vector.slice(0, NATIVE_DIMENSIONS)); return { vector, inputLimited: meta.inputLimited }; } catch { return null; }
}
function projects(value: unknown, username: string | null): SharedProject[] {
  if (!Array.isArray(value) || !username) return [];
  return value.slice(0,12).flatMap((raw) => {
    const parsed = repositorySummarySchema.safeParse(raw);
    if (!parsed.success) return [];
    const row = parsed.data, url = new URL(row.html_url);
    if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password || url.port || url.pathname.split("/")[1]?.toLowerCase() !== username.toLowerCase() || !/^\/[\w-]+\/[\w.-]+\/?$/.test(url.pathname)) return [];
    return [{ name: row.name, description: row.description || row.readme_summary, url: row.html_url, technologies: [...new Set([...row.languages,...row.dependency_frameworks])] }];
  });
}
async function loadScope(db: Reader, actor: WorkspaceActor, request: CandidateMatchRequest,onlyCandidateId?:string): Promise<MatchingScope> {
  const owner = await actorRow(db, actor);
  const publicJd = exists(db.select({ id: jobSources.id }).from(jobSources).where(and(eq(jobSources.jobId, jobs.id), ne(jobSources.provider,"manual"))));
  const managedDrive = exists(db.select({ id: campusDrives.id }).from(campusDrives).where(and(eq(campusDrives.jobId,jobs.id), actor.role === "tpo" ? eq(campusDrives.collegeName,owner.collegeName) : eq(jobs.companyId,owner.companyId!))));
  const [target] = await db.select({ job: { id:jobs.id,title:jobs.title,description:jobs.jdRawText,keywords:jobs.extractedAtsKeywords,vector:jobs.jdEmbedding }, meta:jobEmbeddingMetadata, drive: { minCgpa:campusDrives.minCgpa,years:campusDrives.graduationYears } }).from(jobs).leftJoin(jobEmbeddingMetadata,eq(jobEmbeddingMetadata.jobId,jobs.id)).leftJoin(campusDrives,eq(campusDrives.jobId,jobs.id)).where(and(eq(jobs.id,request.jobId),or(publicJd,managedDrive),actor.role === "company" ? and(eq(jobs.companyId,owner.companyId!),companyJobScope(db,owner.companyId!,owner.companyDomain)) : undefined)).limit(1);
  if (!target) throw new DashboardError("MATCH_JOB_UNAVAILABLE", "Choose a shared published role or an authorized campus drive. Private applicant descriptions cannot be used for matching.",404);
  const minimumCgpa=Math.max(request.minCgpa??0,Number(target.drive?.minCgpa??0));
  const gradeRequested=request.minCgpa!==null||target.drive?.minCgpa!==null&&target.drive?.minCgpa!==undefined;
  const scope = and(eq(users.role,"student"),eq(accountAccess.disabled,false),actor.role === "tpo" ? and(eq(users.collegeName,owner.collegeName),eq(accountAccess.collegeSharing,true)) : exists(db.select({ id:applications.id }).from(applications).where(and(eq(applications.studentId,users.id),eq(applications.jobId,request.jobId),inArray(applications.stage,submittedApplicationStages)))),gradeRequested?gte(users.cgpa,minimumCgpa.toFixed(2)):undefined,target.drive?.years?.length?inArray(users.graduationYear,target.drive.years):undefined,onlyCandidateId?eq(users.id,onlyCandidateId):undefined);
  const [[count], rows] = await Promise.all([
    db.select({ total:sql<number>`count(*)` }).from(users).innerJoin(accountAccess,eq(accountAccess.userId,users.id)).where(scope),
    db.select({ id:users.id,fullName:users.fullName,collegeName:users.collegeName,cgpa:users.cgpa,graduationYear:users.graduationYear,githubUsername:users.githubUsername,
      skills:sql<unknown>`${users.staticProfileJson}->'skills'`,repos:repositorySummaryProjection(users.githubCachedReposJson),vector:users.profileEmbedding,meta:profileEmbeddingMetadata }).from(users).innerJoin(accountAccess,eq(accountAccess.userId,users.id)).leftJoin(profileEmbeddingMetadata,eq(profileEmbeddingMetadata.userId,users.id)).where(scope).orderBy(asc(users.id)).limit(200),
  ]);
  const candidates = rows.flatMap((row) => {
    const cgpa = row.cgpa === null ? null : Number(row.cgpa);
    const minimum = Math.max(request.minCgpa ?? 0,Number(target.drive?.minCgpa ?? 0));
    if ((request.minCgpa !== null || target.drive?.minCgpa !== null && target.drive?.minCgpa !== undefined) && (cgpa === null || cgpa < minimum)) return [];
    if (target.drive?.years?.length && (row.graduationYear === null || !target.drive.years.includes(row.graduationYear))) return [];
    const evidence = projects(row.repos,row.githubUsername);
    if(request.githubEvidenceOnly&&!evidence.length)return [];
    const github = new Set(evidence.flatMap((project) => project.technologies).map(canonicalTechnology));
    if (!request.requiredGithubTech.every((term) => github.has(canonicalTechnology(term)))) return [];
    const skills = !request.githubEvidenceOnly&&Array.isArray(row.skills) ? row.skills.filter((item): item is string => typeof item === "string" && item.length <= 2000).slice(0,150) : [];
    const allSkills=new Set([...skills,...evidence.flatMap((project)=>project.technologies)].map(canonicalTechnology));
    if(!request.requiredSkills.every((term)=>allSkills.has(canonicalTechnology(term))))return [];
    const document = candidateDocument({ skills,projects:evidence });
    if (!document.text) return [];
    return [{ id:row.id,fullName:row.fullName,collegeName:row.collegeName,cgpa,skills,projects:evidence,document,cache:cache(row.vector,row.meta,document),eligibilityNotes:["Similarity does not verify every job requirement. Review experience and other employer criteria."] }];
  });
  const document = jobDocument(target.job);
  return { job:{...target.job,keywords:target.job.keywords??[],document,cache:cache(target.job.vector,target.meta,document)},candidates,total:Number(count.total),scanned:rows.length };
}
const metaValues = (fingerprint:string,limited:boolean) => ({modelKey:MODEL_KEY,fingerprint,nativeDimensions:NATIVE_DIMENSIONS,storageDimensions:STORED_DIMENSIONS,inputLimited:limited,generatedAt:new Date()});

export function createCandidateMatchingStore(db: Database) {
  return {
    load: (actor:WorkspaceActor,request:CandidateMatchRequest) => loadScope(db,actor,request),
    saveJob: (actor:WorkspaceActor,request:CandidateMatchRequest,fingerprint:string,output:EmbeddingOutput) => db.transaction(async(tx)=>{
      await actorRow(tx,actor,true);
      await tx.select({id:jobs.id}).from(jobs).where(eq(jobs.id,request.jobId)).for("update");
      const current=await loadScope(tx,actor,request); if(current.job.document.fingerprint!==fingerprint)return false;
      const values=metaValues(fingerprint,output.limited||current.job.document.limited);
      await tx.update(jobs).set({jdEmbedding:toStoredEmbedding(output.vector)}).where(eq(jobs.id,request.jobId));
      await tx.insert(jobEmbeddingMetadata).values({jobId:request.jobId,...values}).onConflictDoUpdate({target:jobEmbeddingMetadata.jobId,set:values}); return true;
    }),
    saveProfile: (actor:WorkspaceActor,request:CandidateMatchRequest,userId:string,fingerprint:string,output:EmbeddingOutput) => db.transaction(async(tx)=>{
      await actorRow(tx,actor,true);
      await tx.select({id:users.id}).from(users).where(eq(users.id,userId)).for("update");
      const current=(await loadScope(tx,actor,request,userId)).candidates.find((candidate)=>candidate.id===userId);
      if(!current||current.document.fingerprint!==fingerprint)return false;
      const values=metaValues(fingerprint,output.limited||current.document.limited);
      await tx.update(users).set({profileEmbedding:toStoredEmbedding(output.vector)}).where(eq(users.id,userId));
      await tx.insert(profileEmbeddingMetadata).values({userId,...values}).onConflictDoUpdate({target:profileEmbeddingMetadata.userId,set:values});return true;
    }),
    async ranked(actor:WorkspaceActor,request:CandidateMatchRequest) {
      const scope=await loadScope(db,actor,request);
      if(!scope.job.cache)return {scope,rows:[]};
      const ready=scope.candidates.filter((candidate)=>candidate.cache);
      if(!ready.length)return {scope,rows:[]};
      const distance=cosineDistance(users.profileEmbedding,scope.job.cache.vector);
      // Sort the bounded authorized pool exactly rather than using a global
      // approximate HNSW ordering that could underfill a tenant's shortlist.
      const rows=await db.select({id:users.id,similarity:sql<number>`1-(${distance})`}).from(users).innerJoin(accountAccess,eq(accountAccess.userId,users.id)).innerJoin(profileEmbeddingMetadata,eq(profileEmbeddingMetadata.userId,users.id)).where(and(eq(accountAccess.disabled,false),isNotNull(users.profileEmbedding),eq(profileEmbeddingMetadata.modelKey,MODEL_KEY),or(...ready.map((candidate)=>and(eq(users.id,candidate.id),eq(profileEmbeddingMetadata.fingerprint,candidate.document.fingerprint)))),actor.role==="tpo"?and(eq(accountAccess.collegeSharing,true),eq(users.collegeName,(await actorRow(db,actor)).collegeName)):exists(db.select({id:applications.id}).from(applications).where(and(eq(applications.studentId,users.id),eq(applications.jobId,request.jobId),inArray(applications.stage,submittedApplicationStages)))))).orderBy(sql`(${distance}) + 0`,asc(users.id));
      const latest=await loadScope(db,actor,request);
      const fresh=latest.job.cache&&latest.job.document.fingerprint===scope.job.document.fingerprint?rows.filter((rank)=>{
        const current=latest.candidates.find((row)=>row.id===rank.id);
        return current?.cache&&current.document.fingerprint===scope.candidates.find((row)=>row.id===rank.id)?.document.fingerprint;
      }):[];
      return {scope:latest,rows:fresh};
    },
  };
}
export type CandidateMatchingStore=ReturnType<typeof createCandidateMatchingStore>;
