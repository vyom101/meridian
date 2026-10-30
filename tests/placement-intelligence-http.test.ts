import { describe,expect,it } from "vitest";
import { createPlacementIntelligenceHandler } from "../src/lib/placement-intelligence/http";
import { placementRep as rep } from "./fixtures/placement";
describe("placement intelligence HTTP",()=>{
  it("rejects students without loading metrics and hides internal read errors",async()=>{
    const read=async()=>{throw new Error("postgres://secret-database");};
    const denied=createPlacementIntelligenceHandler({requireSession:async()=>({...rep,role:"student"}),read});
    expect((await denied()).status).toBe(403);
    const handler=createPlacementIntelligenceHandler({requireSession:async()=>rep,read});
    const result=await handler();expect(result.status).toBe(503);expect(await result.text()).not.toMatch(/postgres|secret-database/);
    expect(result.headers.get("cache-control")).toContain("no-store");
  });
});
