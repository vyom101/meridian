import { canonicalTechnology,knownTechnologyNames } from "../../github/evidence";
import { containsTerm,validateGroundedResume } from "./grounding";
import type { AtsResume,GenerationInput,GithubEvidence,StaticProfile } from "./schemas";

const unique=(values:string[],max=50)=>{
  const seen=new Set<string>();
  return values.filter(value=>{
    const key=canonicalTechnology(value);
    if(!value.trim()||value.length>100||seen.has(key))return false;
    seen.add(key);return true;
  }).slice(0,max);
};
function sourceExcerpt(value:string) {
  const clean=value.replace(/\s+/g," ").trim();
  if(clean.length<=1500)return clean;
  // Do not create a new proper name or numerical unit by cutting a token.
  const prefix=clean.slice(0,1500);
  return prefix.slice(0,Math.max(0,prefix.lastIndexOf(" "))).replace(/\s+[\d.,%x]+$/i,"").trim();
}
/** Last-resort prose is assembled only from the current invocation's sources.
 * No rejected model text, JD achievement, or additional model call is used.
 * The result still has to pass the full, normal grounding gate before return.
 */
export function createEvidenceResume(input:GenerationInput,keywords:string[],profile:StaticProfile,repos:GithubEvidence[]):AtsResume {
  const ranked=[...repos].sort((a,b)=>score(b)-score(a));
  function score(repo:GithubEvidence) {
    const labels=new Set([...repo.languages,...repo.dependency_frameworks].map(canonicalTechnology));
    return keywords.reduce((total,keyword)=>total+Number(labels.has(canonicalTechnology(keyword)))*10,0)+Number(repo.manifests.length>0)+Number(!!repo.deployed_url);
  }
  const technologies=unique([...profile.skills,...ranked.flatMap(repo=>[...repo.languages,...repo.dependency_frameworks])]);
  const languages=new Set(["JavaScript","TypeScript","Python","Java","C++","C#","SQL","Ruby","PHP","Swift","Kotlin","HTML","CSS","Rust","Solidity"].map(canonicalTechnology));
  const databases=new Set(["PostgreSQL","MySQL","MongoDB","SQLite","Redis"].map(canonicalTechnology));
  const tools=new Set(["Docker","Kubernetes","Git","GitHub Actions","Linux","AWS","Azure","Google Cloud","Terraform","Ansible"].map(canonicalTechnology));
  const skills:AtsResume["skills_categorized"]={languages:[],frameworks:[],databases:[],tools:[],other:[]};
  for(const name of technologies){const key=canonicalTechnology(name);skills[languages.has(key)?"languages":databases.has(key)?"databases":tools.has(key)?"tools":"other"].push(name);}
  const summarySkills=technologies.slice(0,10).join(", ");
  const raw={
    target_role:input.target_role,ats_match_score:0,matched_keywords:[],
    summary:summarySkills?`Student with documented skills in ${summarySkills}.`:"Student with documented education.",
    skills_categorized:skills,
    experience:profile.past_experience.map(entry=>{
      const source=JSON.stringify(entry);
      const tech=unique(knownTechnologyNames.filter(name=>containsTerm(source,name)),5);
      return {...entry,bullets:entry.bullets.slice(0,3).map(bullet=>{
        const excerpt=sourceExcerpt(bullet);
        return `Accomplished documented work as measured by ${excerpt?`the saved description "${excerpt}"`:"the saved experience record"}, by implementing ${tech.length?tech.join(", "):"the recorded responsibilities"}.`;
      })};
    }),
    selected_github_projects:ranked.slice(0,4).map(repo=>{
      const labels=unique([...repo.languages,...repo.dependency_frameworks],8);
      return {name:repo.name,url:repo.html_url,technologies:labels,
        bullets:[`Accomplished documented project work as measured by ${repo.commit_count} commits, by implementing ${labels.length?labels.join(", "):"the recorded repository work"}.`]};
    }),
    education:profile.education.map(entry=>({...entry,cgpa:entry.cgpa??null})),
    certifications:profile.certificates.map(entry=>({...entry,credential_url:entry.credential_url??null})),
  };
  return validateGroundedResume(raw,input,keywords,profile,repos);
}
