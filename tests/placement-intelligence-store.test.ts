import { afterAll,beforeAll,beforeEach,describe,expect,it,vi } from "vitest";
import { createPlacementIntelligenceStore } from "../src/lib/placement-intelligence/store";
import { buildPlacementIntelligence } from "../src/lib/placement-intelligence/engine";
import { placementDatabase,placementIds as id,placementRep as rep,placementTpo as tpo } from "./fixtures/placement";

describe("scoped placement intelligence reads",()=>{
  let fixture:Awaited<ReturnType<typeof placementDatabase>>;let store:ReturnType<typeof createPlacementIntelligenceStore>;
  beforeAll(async()=>{fixture=await placementDatabase();store=createPlacementIntelligenceStore(fixture.db);});
  beforeEach(async()=>{await fixture.reset();});afterAll(async()=>fixture?.pg.close());
  function changeAfterSnapshot(change:()=>Promise<unknown>) {
    const query=fixture.pg.query.bind(fixture.pg);
    const spy=vi.spyOn(fixture.pg,"query").mockImplementation(async(text,params,options)=>{
      const result=await query(text,params,options);
      if(text.startsWith("select")&&text.includes('"application_stage_events"')) {
        spy.mockRestore();await change();
      }
      return result;
    });
    return spy;
  }
  it("keeps TPO history within college sharing and company metrics within submitted applicants",async()=>{
    await fixture.pg.query("INSERT INTO app_runtime.application_stage_events(application_id,from_stage,to_stage,source,reason,occurred_at) VALUES($1,'applied','oa_received','tracker','SECRET EMAIL BODY','2026-10-01T12:00:00Z')",[id.application]);
    const college=await store.read(tpo);expect(college.applications.map((row)=>row.studentId).sort()).toEqual([id.student,id.saver]);
    expect(college.events).toHaveLength(1);expect(JSON.stringify(college)).not.toMatch(/SECRET EMAIL|PRIVATE EXPERIENCE|related@/);
    const company=buildPlacementIntelligence(await store.read(rep));expect(company.summary).toMatchObject({submitted:3,applications:3});
    expect(company.summary.stages.saved).toBe(0);
    await fixture.pg.query("UPDATE app_runtime.account_access SET college_sharing=false WHERE user_id=$1",[id.student]);
    const revoked=await store.read(tpo);expect(revoked.events).toEqual([]);expect(revoked.applications.some((row)=>row.studentId===id.student)).toBe(false);
  });
  it("recommends sourced uncontacted public leads, not already managed relationships",async()=>{
    await fixture.pg.query("INSERT INTO app_runtime.scout_evidence(company_id,source_url,quote,fingerprint) VALUES($1,'https://employer.example/about','Employer official company website.','company-source')",[id.company]);
    const first=buildPlacementIntelligence(await store.read(tpo));expect(first.insights.some((row)=>row.category==="outreach"&&row.title.includes("Employer"))).toBe(true);
    await fixture.pg.query('INSERT INTO "college_company_Outreach"(id,college_name,company_id,tpo_stage) VALUES(gen_random_uuid(),\'Assigned College\',$1,\'contacted\')',[id.company]);
    expect(buildPlacementIntelligence(await store.read(tpo)).insights.some((row)=>row.category==="outreach"&&row.title.includes("Employer"))).toBe(false);
  });
  it("denies student, disabled and company-grant-revoked reads",async()=>{
    await expect(store.read({userId:id.student,role:"student"})).rejects.toMatchObject({status:403});
    await fixture.pg.query("UPDATE app_runtime.account_access SET disabled=true WHERE user_id=$1",[id.tpo]);
    await expect(store.read(tpo)).rejects.toMatchObject({status:403});
    await fixture.pg.query("UPDATE app_runtime.account_access SET company_id=null WHERE user_id=$1",[id.rep]);
    await expect(store.read(rep)).rejects.toMatchObject({status:403});
  });
  it.each(["company","college","consent"] as const)("does not return stale private metrics when %s access changes during the read",async(change)=>{
    const spy=changeAfterSnapshot(()=>change==="company"
      ?fixture.pg.query("UPDATE app_runtime.account_access SET company_id=$1 WHERE user_id=$2",[id.otherCompany,id.rep])
      :change==="college"?fixture.pg.query("UPDATE users SET college_name='Other College' WHERE id=$1",[id.tpo])
      :fixture.pg.query("UPDATE app_runtime.account_access SET college_sharing=false WHERE user_id=$1",[id.student]));
    try {await expect(store.read(change==="company"?rep:tpo)).rejects.toMatchObject({status:403});}
    finally {spy.mockRestore();}
  });
  it("rechecks submitted applicant access when an application is withdrawn during the read",async()=>{
    const spy=changeAfterSnapshot(()=>fixture.pg.query("UPDATE applications SET stage='saved' WHERE id=$1",[id.application]));
    try {await expect(store.read(rep)).rejects.toMatchObject({status:403});}
    finally {spy.mockRestore();}
  });
});
