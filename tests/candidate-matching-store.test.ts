import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createCandidateMatchingStore } from "../src/lib/candidate-matching/store";
import { createCandidateMatchingService } from "../src/lib/candidate-matching/service";
import { placementDatabase, placementIds as id, placementRep as rep, placementTpo as tpo } from "./fixtures/placement";
import type { EmbeddingClient } from "../src/lib/candidate-matching/embeddings";
import type { WorkspaceActor } from "../src/lib/workspace/schemas";

describe("authorized semantic candidate ranking and cache", () => {
  let fixture: Awaited<ReturnType<typeof placementDatabase>>;
  let store: ReturnType<typeof createCandidateMatchingStore>;
  let inputs: string[];
  const embeddings: EmbeddingClient = { async embed(text) { inputs.push(text); return { vector: [text.includes("React") ? 1 : 0, text.includes("React") ? 0 : 1, ...Array<number>(382).fill(0)], limited: false }; } };
  const match = (actor: WorkspaceActor = rep, extra: object = {}) => createCandidateMatchingService({ store, embeddings }).match(actor, { jobId: id.job, ...extra });
  beforeAll(async () => { fixture = await placementDatabase(); store = createCandidateMatchingStore(fixture.db); });
  beforeEach(async () => { await fixture.reset(); inputs = []; });
  afterAll(async () => fixture?.pg.close());

  it("ranks only submitted applicants to this exact company role and reuses vectors without another inference", async () => {
    const result = await match();
    expect(result.candidates.map((row) => row.fullName)).toEqual(["Related Applicant", "Unshared Applicant", "Foreign Applicant"]);
    expect(result.coverage).toMatchObject({ ranked: 3, pending: 0, prepared: 3, partial: false });
    expect(inputs).toHaveLength(4);
    expect(inputs.join("\n")).not.toMatch(/PRIVATE EXPERIENCE|related@|Related Applicant|Assigned College/);
    expect((await match()).candidates[0].similarity).toBeCloseTo(1);
    expect(inputs).toHaveLength(4);
    await fixture.pg.query("INSERT INTO applications(id,student_id,job_id,stage) VALUES($1,$2,$3,'applied')", [randomUUID(),id.saver,id.otherJob]);
    expect((await match()).candidates.some((row) => row.id === id.saver)).toBe(false);
  });
  it("restricts TPO results to sharing students at the exact college, including those who have not applied", async () => {
    const result = await match(tpo);
    expect(result.candidates.map((row) => row.id)).toEqual([id.student,id.saver]);
    await fixture.pg.query("UPDATE app_runtime.account_access SET college_sharing=false WHERE user_id=$1", [id.student]);
    expect((await match(tpo)).candidates.map((row) => row.id)).toEqual([id.saver]);
  });
  it("applies CGPA and complete required repository technologies before semantic ordering", async () => {
    expect((await match(rep, { minCgpa: 8.5 })).candidates.map((row) => row.id)).toEqual([id.student]);
    expect((await match(rep, { requiredGithubTech: ["React"] })).candidates.map((row) => row.id)).toEqual([id.student]);
    expect((await match(rep, { requiredGithubTech: ["Java"] })).candidates).toEqual([]);
  });
  it("invalidates changed evidence and JDs while retaining unaffected candidate caches", async () => {
    await match(); inputs = [];
    await fixture.pg.query("UPDATE users SET static_profile_json=jsonb_set(static_profile_json,'{skills}','[\"Go\"]'),github_cached_repos_json=null WHERE id=$1", [id.student]);
    await match(); expect(inputs).toHaveLength(1); expect(inputs[0]).toContain("Go");
    inputs = []; await fixture.pg.query("UPDATE jobs SET jd_raw_text='Build scalable Go services and reliable backend data pipelines.' WHERE id=$1", [id.job]);
    await match(); expect(inputs).toHaveLength(1); expect(inputs[0]).toContain("Go services");
  });
  it("rejects a foreign company role, a private student JD and disabled/grant-revoked actors", async () => {
    await expect(match(rep, { jobId: id.otherJob })).rejects.toMatchObject({ status: 404 });
    await fixture.pg.query("DELETE FROM app_runtime.job_sources WHERE job_id=$1", [id.job]);
    await expect(match()).rejects.toMatchObject({ status: 404 });
    await fixture.pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1", [id.tpo]);
    await expect(match(tpo)).rejects.toMatchObject({ status: 403 });
    await fixture.pg.query("UPDATE app_runtime.account_access SET company_id=null WHERE user_id=$1", [id.rep]);
    await expect(match()).rejects.toMatchObject({ status: 403 });
  });
  it("does not persist or return a profile changed during local inference", async () => {
    const changing: EmbeddingClient = { async embed(text) {
      if (text.startsWith("Skills: React")) await fixture.pg.query("UPDATE users SET static_profile_json=jsonb_set(static_profile_json,'{skills}','[\"Changed\"]'),github_cached_repos_json=null WHERE id=$1", [id.student]);
      return embeddings.embed(text);
    } };
    const result = await createCandidateMatchingService({ store, embeddings: changing }).match(rep, { jobId: id.job });
    expect(result.candidates.some((row) => row.id === id.student)).toBe(false);
    expect(result.coverage.partial).toBe(true);
    expect((await fixture.pg.query("SELECT profile_embedding FROM users WHERE id=$1", [id.student])).rows).toEqual([{ profile_embedding: null }]);
  });
  it("continues bounded preparation with missing profiles instead of redoing the first batch", async () => {
    for (let index=0;index<22;index++) {
      const studentId=randomUUID();
      await fixture.pg.query("INSERT INTO users(id,role,full_name,email,college_name,static_profile_json) VALUES($1,'student',$2,$3,'Assigned College','{\"skills\":[\"Python\"]}')", [studentId,`Extra ${index}`,`extra${index}@example.com`]);
      await fixture.pg.query("INSERT INTO app_runtime.account_access(user_id,college_sharing) VALUES($1,true)", [studentId]);
    }
    const first=await match(tpo); expect(first.coverage).toMatchObject({ prepared:20,pending:4,partial:true });
    const second=await match(tpo); expect(second.coverage).toMatchObject({ prepared:4,pending:0,partial:false });
    expect(inputs).toHaveLength(25);
  });
  it("uses CGPA before the scan limit so narrowing filters can find candidates beyond the first 200",async()=>{
    await fixture.pg.exec("UPDATE users SET cgpa=1 WHERE role='student'; INSERT INTO users(id,role,full_name,email,college_name,cgpa,static_profile_json) SELECT gen_random_uuid(),'student','Bulk student','bulk'||i||'@example.com','Assigned College',1,'{\"skills\":[\"Python\"]}' FROM generate_series(1,201) i; INSERT INTO users(id,role,full_name,email,college_name,cgpa,static_profile_json) VALUES('ffffffff-ffff-4fff-8fff-ffffffffffff','student','Qualified late candidate','qualified@example.com','Assigned College',9.5,'{\"skills\":[\"React\"]}'); INSERT INTO app_runtime.account_access(user_id,college_sharing) SELECT id,true FROM users WHERE email LIKE 'bulk%@example.com' OR email='qualified@example.com'");
    const result=await match(tpo,{minCgpa:9});
    expect(result.candidates.map((row)=>row.fullName)).toEqual(["Qualified late candidate"]);
    expect(result.coverage).toMatchObject({scanned:1,partial:false});
  });
  it("does not initialize inference or write vectors for an empty eligible pool",async()=>{
    const result=await match(rep,{requiredGithubTech:["UnrecordedTechnology"]});
    expect(result.candidates).toEqual([]);expect(inputs).toEqual([]);
    expect((await fixture.pg.query("SELECT * FROM app_runtime.job_embedding_metadata")).rows).toEqual([]);
  });
  it("honors repository-only evidence and sharing revoked during inference",async()=>{
    expect((await match(rep,{githubEvidenceOnly:true})).candidates.map((row)=>row.id)).toEqual([id.student]);
    await fixture.reset();inputs=[];
    const changing:EmbeddingClient={async embed(text){if(text.startsWith("Skills: React"))await fixture.pg.query("UPDATE app_runtime.account_access SET college_sharing=false WHERE user_id=$1",[id.student]);return embeddings.embed(text);}};
    const result=await createCandidateMatchingService({store,embeddings:changing}).match(tpo,{jobId:id.job});
    expect(result.candidates.map((row)=>row.id)).toEqual([id.saver]);
  });
  it("keeps self-declared profile skills out of repository-only semantic inputs",async()=>{
    await match(rep,{githubEvidenceOnly:true});
    expect(inputs.slice(1).every((text)=>!text.includes("Skills:"))).toBe(true);
    expect(inputs[1]).toContain("Project:");
  });
});
