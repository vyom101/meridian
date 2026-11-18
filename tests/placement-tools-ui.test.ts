import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe,expect,it } from "vitest";
import { CandidateMatchingPanel,CandidateMatchResults } from "../src/components/candidate-matching/panel";
import { PlacementIntelligenceResults } from "../src/components/placement-intelligence/panel";
import { buildPlacementIntelligence } from "../src/lib/placement-intelligence/engine";
import type { CandidateMatchResponse } from "../src/lib/candidate-matching/schemas";

describe("matching and intelligence views",()=>{
  it("renders role selection with no automatic embedding request or pretend candidate result",()=>{
    const html=renderToStaticMarkup(createElement(CandidateMatchingPanel,{jobs:[],role:"company",onAsk:()=>{}}));
    expect(html).toContain("Match candidates to a role");expect(html).toContain("disabled");expect(html).not.toContain("Semantic similarity:");
  });
  it("shows partial preparation and raw similarity without presenting a hiring probability",()=>{
    const report:CandidateMatchResponse={jobId:"43000000-0000-4000-8000-000000000001",jobTitle:"Frontend Developer",model:"Local MiniLM",generatedAt:new Date().toISOString(),coverage:{total:3,scanned:3,eligible:3,ranked:1,pending:2,prepared:1,partial:true,jobInputLimited:false},candidates:[{id:"13000000-0000-4000-8000-000000000003",fullName:"Candidate",collegeName:"College",cgpa:8,similarity:0.723,matchedSkills:["React"],missingSkills:["TypeScript"],projects:[],eligibilityNotes:["Review experience."],inputLimited:false,explanation:{summary:"Built 1 shared project using React (storefront).",evidence:[{skill:"React",projects:[{name:"storefront",url:"https://github.com/c/storefront"}]}]}}]};
    const html=renderToStaticMarkup(createElement(CandidateMatchResults,{report}));
    expect(html).toContain("0.723");expect(html).toContain("2");expect(html).toContain("TypeScript");expect(html).not.toMatch(/72\.3%|ATS pass/);expect(html).toContain("Why this match:");expect(html).toContain("https://github.com/c/storefront");
  });
  it("renders insufficient observation history without inventing a conversion rate",()=>{
    const report=buildPlacementIntelligence({role:"tpo",collegeName:"College",applications:[],students:[],events:[],drives:[],leads:[],totalApplications:0,limited:false});
    const html=renderToStaticMarkup(createElement(PlacementIntelligenceResults,{report}));
    expect(html).toContain("More observed history is needed");expect(html).not.toContain("NaN");expect(html).not.toContain("Infinity");
  });
});
