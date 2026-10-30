import { describe,expect,it } from "vitest";
import { createCandidateMatchingHandlers } from "../src/lib/candidate-matching/http";
import { placementIds as id,placementRep as rep } from "./fixtures/placement";
import { DashboardError } from "../src/lib/dashboard/read-model";

const request=(body:unknown={jobId:id.job},origin="https://placement.example")=>new Request("https://placement.example/api/candidates/match",{method:"POST",headers:{origin,"content-type":"application/json"},body:JSON.stringify(body)});
describe("candidate matching HTTP boundary",()=>{
  it("blocks students, anonymous requests, forged tenant fields and cross-site calls before inference",async()=>{
    const unavailable=async()=>{throw new Error("Inference must not run");};
    const student=createCandidateMatchingHandlers({requireSession:async()=>({...rep,role:"student"}),match:unavailable});
    expect((await student.post(request())).status).toBe(403);
    const anonymous=createCandidateMatchingHandlers({requireSession:async()=>{throw new DashboardError("ACCOUNT_REQUIRED","Sign in",401);},match:unavailable});
    expect((await anonymous.post(request())).status).toBe(401);
    const signed=createCandidateMatchingHandlers({requireSession:async()=>rep,match:unavailable});
    expect((await signed.post(request({jobId:id.job,companyId:id.company}))).status).toBe(400);
    expect((await signed.post(request(undefined,"https://evil.example"))).status).toBe(403);
  });
  it("returns no internal model/database details when inference fails",async()=>{
    const signed=createCandidateMatchingHandlers({requireSession:async()=>rep,match:async()=>{throw new Error("secret-model-path postgres://password");}});
    const response=await signed.post(request());expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/secret-model|postgres|password/);
    expect(response.headers.get("cache-control")).toContain("no-store");
  });
});
