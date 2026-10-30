import { describe,expect,it } from "vitest";
import { createEvidenceResume } from "../src/lib/agents/cv-generator/recovery";
import { validateGroundedResume } from "../src/lib/agents/cv-generator/grounding";
import { reviewResumeDraft } from "../src/lib/resumes/review";
import { profile,repositories,target } from "./fixtures/resume";

const keywords=["React","TypeScript","PostgreSQL","Docker","Python"];
const wire=(resume:ReturnType<typeof createEvidenceResume>)=>({...resume,education:resume.education.map(row=>({...row,cgpa:row.cgpa??null})),certifications:resume.certifications.map(row=>({...row,credential_url:row.credential_url??null}))});
describe("evidence-only recovery of an unsupported resume",()=>{
  it("keeps exact identities and sourced technologies while passing the unchanged full grounding gate",()=>{
    const result=createEvidenceResume(target,keywords,profile,repositories);
    expect(result.target_role).toBe(target.target_role);
    expect(result.education).toEqual(profile.education);
    const identities=(rows:typeof profile.past_experience)=>rows.map(({company,title,start_date,end_date})=>({company,title,start_date,end_date}));
    expect(identities(result.experience)).toEqual(identities(profile.past_experience));
    expect(result.matched_keywords).toEqual(["React","TypeScript","PostgreSQL","Docker"]);
    expect(result.ats_match_score).toBe(80);
    expect(()=>validateGroundedResume(wire(result),target,keywords,profile,repositories)).not.toThrow();
    expect(reviewResumeDraft(result,{targetRole:target.target_role,jobDescription:target.job_description,profile,repositories}).canSave).toBe(true);
    expect(result.experience[0].bullets.join(" ")).not.toContain("Python");
  });
  it("uses a smaller honest draft for no repositories, no work experience or no saved skills",()=>{
    const sparse={...profile,past_experience:[],certificates:[],skills:[],education:profile.education.map(({institution,degree,graduation_year})=>({institution,degree,graduation_year}))};
    const result=createEvidenceResume(target,keywords,sparse,[]);
    expect(result.selected_github_projects).toEqual([]);expect(result.experience).toEqual([]);
    expect(result.matched_keywords).toEqual([]);expect(result.ats_match_score).toBe(0);
    expect(()=>validateGroundedResume(wire(result),target,keywords,sparse,[])).not.toThrow();
  });
  it("ranks actual owned repositories by evidenced JD technologies and never pads the shortlist",()=>{
    const python={...repositories[0],name:"python-service",html_url:"https://github.com/student/python-service",languages:["Python"],dependency_frameworks:["FastAPI"],description:"Python service",readme_content:"Python service using FastAPI.",manifests:[],dependency_files:[]};
    const result=createEvidenceResume({...target,target_role:"Python Developer"},["Python","FastAPI"],profile,[...repositories,python]);
    expect(result.selected_github_projects[0].name).toBe("python-service");
    expect(result.selected_github_projects).toHaveLength(4);
    expect(new Set(result.selected_github_projects.map(row=>row.url)).size).toBe(4);
    expect(result.experience[0].bullets.join(" ")).not.toContain("Python");
  });
  it("preserves certificates with optional fields and nontechnical experience without inventing technical work",()=>{
    const saved={...profile,past_experience:[{company:"Campus Help Desk",title:"Volunteer",start_date:"2026-01",end_date:null,bullets:["Assisted students with registration enquiries."]}],certificates:[{name:"Introductory Course",issuer:"Example College",issued_at:"2026"}]};
    const result=createEvidenceResume(target,keywords,saved,repositories);
    expect(result.certifications).toEqual(saved.certificates);
    expect(result.experience[0].bullets.join(" ")).not.toMatch(/React|TypeScript|Python|20 students|28 commits/);
    expect(()=>validateGroundedResume(wire(result),target,keywords,saved,repositories)).not.toThrow();
  });
  it("does not manufacture metrics from repository commit counts or dependency versions",()=>{
    const result=createEvidenceResume(target,keywords,profile,repositories);
    expect(result.experience[0].bullets.join(" ")).not.toMatch(/28 commits|99%|19 users/);
    for(const project of result.selected_github_projects){expect(project.bullets.join(" ")).not.toMatch(/28 (?:users|students)|19 (?:users|students)|99%/);}
  });
  it("retains a technology literally recorded in an experience even when omitted from the separate skills list",()=>{
    const saved={...profile,skills:[],past_experience:[{...profile.past_experience[0],bullets:["Developed Python scripts for data processing."]}]};
    const result=createEvidenceResume(target,keywords,saved,[]);
    expect(result.experience[0].bullets.join(" ")).toContain("Python");
    expect(reviewResumeDraft(result,{targetRole:target.target_role,jobDescription:target.job_description,profile:saved,repositories:[]}).canSave).toBe(true);
  });
});
