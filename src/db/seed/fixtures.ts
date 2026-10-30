import type { GithubRepository, NewApplication, NewCollegeCompanyOutreach, NewCompany, NewContact, NewJob, NewUser, StaticProfile, TailoredCv } from "../schema";

// Every person, employer, institution, repository, and activity below is fictional.
// Reserved .example domains prevent demo email from addressing real recipients.
const id = (entity: number, row: number) => `${entity}0000000-0000-4000-8000-${String(row).padStart(12, "0")}`;
export const demoCollege = "Harbour Institute of Technology";
export const secondDemoCollege = "Riverdale Engineering College";

const aaravProfile: StaticProfile = {
  past_experience: [{ company: "Campus Software Club (demo)", title: "Student Developer", start_date: "2026-01", end_date: "2026-06", bullets: ["Built a campus queue application using TypeScript, React, and PostgreSQL."] }],
  education: [{ institution: demoCollege, degree: "B.Tech in Computer Science", graduation_year: 2027, cgpa: 8.6 }],
  certificates: [{ name: "Database Fundamentals (demo)", issuer: "Campus Software Club (demo)", issued_at: "2026-05" }],
  skills: ["TypeScript", "React", "Next.js", "PostgreSQL", "Docker", "Git"],
};

const aaravRepos: GithubRepository[] = [{
  name: "campus-queue-demo",
  html_url: "https://github.com/placement-demo-aarav/campus-queue-demo",
  description: "Fictional repository fixture for the placement app.",
  readme_summary: "A fictional campus queue application using Next.js and PostgreSQL, with a Docker development setup.",
  languages: ["TypeScript", "SQL"],
  dependency_frameworks: ["Next.js", "React", "Drizzle ORM"],
  dependency_files: ["package.json", "Dockerfile"],
  commit_count: 28,
  deployed_url: null,
}];

const sampleCv: TailoredCv = {
  target_role: "Full Stack Developer",
  ats_match_score: 72,
  matched_keywords: ["TypeScript", "React", "Next.js", "PostgreSQL", "Docker"],
  summary: "Fictional sample CV: computer science student building web applications with TypeScript, React, and PostgreSQL. This payload was authored as demo data, not generated or verified by AI.",
  skills_categorized: { languages: ["TypeScript", "SQL"], frameworks: ["React", "Next.js"], tools: ["PostgreSQL", "Docker", "Git"] },
  experience: aaravProfile.past_experience,
  selected_github_projects: [{ name: aaravRepos[0].name, url: aaravRepos[0].html_url, technologies: ["TypeScript", "Next.js", "PostgreSQL"], bullets: ["Built a campus queue application with a Docker development setup."] }],
  education: aaravProfile.education,
  certifications: aaravProfile.certificates,
};

export const demoUsers = [
  { id: id(1, 1), role: "student", fullName: "Aarav Mehta", email: "aarav@students.example", collegeName: demoCollege, graduationYear: 2027, cgpa: "8.60", githubUsername: "placement-demo-aarav", staticProfileJson: aaravProfile, githubCachedReposJson: aaravRepos },
  { id: id(1, 2), role: "student", fullName: "Mira Nair", email: "mira@students.example", collegeName: demoCollege, graduationYear: 2027, cgpa: "9.12", staticProfileJson: { past_experience: [], education: [{ institution: demoCollege, degree: "B.Tech in Information Technology", graduation_year: 2027, cgpa: 9.12 }], certificates: [], skills: ["Python", "SQL", "FastAPI", "PostgreSQL"] } },
  { id: id(1, 3), role: "student", fullName: "Dev Shah", email: "dev@students.example", collegeName: secondDemoCollege, graduationYear: 2026, cgpa: "8.35", staticProfileJson: { past_experience: [], education: [{ institution: secondDemoCollege, degree: "B.E. in Computer Engineering", graduation_year: 2026 }], certificates: [], skills: ["Java", "Spring Boot", "Docker", "SQL"] } },
  { id: id(1, 4), role: "tpo", fullName: "Kavita Rao", email: "kavita@harbour-college.example", collegeName: demoCollege },
  { id: id(1, 5), role: "tpo", fullName: "Rohan Sen", email: "rohan@riverdale-college.example", collegeName: secondDemoCollege },
  { id: id(1, 6), role: "company_rep", fullName: "Isha Kapoor", email: "isha@aurora-labs.example", collegeName: demoCollege },
  { id: id(1, 7), role: "company_rep", fullName: "Priya Desai", email: "priya@circuit-works.example", collegeName: secondDemoCollege },
] satisfies NewUser[];

export const demoCompanies = [
  { id: id(2, 1), name: "Aurora Labs (demo)", domain: "aurora-labs.example", headcountRange: "10-20", hqLocation: "Mumbai", workPolicy: "hybrid", industryTags: ["AI", "SaaS"], discoveredByUserId: id(1, 1) },
  { id: id(2, 2), name: "Circuit Works (demo)", domain: "circuit-works.example", headcountRange: "50-200", hqLocation: "Mumbai", workPolicy: "hybrid", industryTags: ["FinTech", "SaaS"], discoveredByUserId: id(1, 4) },
  { id: id(2, 3), name: "Orbit Cloud (demo)", domain: "orbit-cloud.example", headcountRange: "200+", hqLocation: "Bengaluru", workPolicy: "remote", industryTags: ["Cloud", "Developer Tools"], discoveredByUserId: id(1, 2) },
] satisfies NewCompany[];

export const demoContacts = [
  { id: id(3, 1), companyId: id(2, 1), fullName: "Nikhil Menon", jobTitle: "VP Engineering", seniorityLevel: "vp", email: null, linkedinUrl: "https://www.linkedin.com/in/placement-demo-nikhil-menon", location: "Mumbai", isAlumni: true, alumniCollegeName: demoCollege, alumniGraduationYear: 2018, sourceQuery: "DEMO: Find VP+ alumni in Mumbai at hybrid startups with 10-20 people" },
  { id: id(3, 2), companyId: id(2, 1), fullName: "Isha Kapoor", jobTitle: "Technical Recruiter", seniorityLevel: "recruiter", email: "isha@aurora-labs.example", linkedinUrl: "https://www.linkedin.com/in/placement-demo-isha-kapoor", location: "Mumbai", isAlumni: false, sourceQuery: "DEMO: Who recruits for Aurora Labs?" },
  { id: id(3, 3), companyId: id(2, 2), fullName: "Priya Desai", jobTitle: "Director of Talent", seniorityLevel: "director", email: "priya@circuit-works.example", linkedinUrl: "https://www.linkedin.com/in/placement-demo-priya-desai", location: "Mumbai", isAlumni: true, alumniCollegeName: secondDemoCollege, alumniGraduationYear: 2015, sourceQuery: "DEMO: Find alumni hiring at Circuit Works" },
  { id: id(3, 4), companyId: id(2, 3), fullName: "Arjun Rao", jobTitle: "Chief Technology Officer", seniorityLevel: "cxo", email: null, linkedinUrl: "https://www.linkedin.com/in/placement-demo-arjun-rao", location: "Bengaluru", isAlumni: true, alumniCollegeName: demoCollege, alumniGraduationYear: 2012, sourceQuery: "DEMO: Find senior alumni at remote cloud companies" },
] satisfies NewContact[];

export const demoJobs = [
  { id: id(4, 1), companyId: id(2, 1), title: "Full Stack Developer", jdRawText: "Fictional demo role: build web applications with TypeScript, React, Next.js and PostgreSQL. Use Docker and Git. Hybrid in Mumbai.", extractedAtsKeywords: ["TypeScript", "React", "Next.js", "PostgreSQL", "Docker", "Git"], channel: "direct_off_campus", location: "Mumbai", workPolicy: "hybrid" },
  { id: id(4, 2), companyId: id(2, 2), title: "Backend Engineer", jdRawText: "Fictional campus role: implement Java and Spring Boot services with SQL, automated testing, and Docker.", extractedAtsKeywords: ["Java", "Spring Boot", "SQL", "Docker"], channel: "on_campus_tpo", location: "Mumbai", workPolicy: "hybrid" },
  { id: id(4, 3), companyId: id(2, 3), title: "Platform Engineering Intern", jdRawText: "Fictional campus internship: build Python services, PostgreSQL integrations, and container workflows.", extractedAtsKeywords: ["Python", "PostgreSQL", "Docker"], channel: "on_campus_tpo", location: "Bengaluru", workPolicy: "remote" },
  { id: id(4, 4), companyId: id(2, 1), title: "Frontend Engineer", jdRawText: "Fictional demo role: build accessible React interfaces with TypeScript, HTML, and CSS.", extractedAtsKeywords: ["React", "TypeScript", "HTML", "CSS"], channel: "direct_off_campus", location: "Mumbai", workPolicy: "hybrid" },
  { id: id(4, 5), companyId: id(2, 2), title: "Data Engineering Intern", jdRawText: "Fictional internship: build Python and SQL pipelines with PostgreSQL and data quality checks.", extractedAtsKeywords: ["Python", "SQL", "PostgreSQL"], channel: "direct_off_campus", location: "Mumbai", workPolicy: "hybrid" },
  { id: id(4, 6), companyId: id(2, 3), title: "Graduate Backend Engineer", jdRawText: "Fictional graduate role: develop Java services with Spring Boot, Docker, and PostgreSQL.", extractedAtsKeywords: ["Java", "Spring Boot", "Docker", "PostgreSQL"], channel: "on_campus_tpo", location: "Bengaluru", workPolicy: "remote" },
] satisfies NewJob[];

export const demoApplications = [
  { id: id(5, 1), studentId: id(1, 1), jobId: id(4, 1), appliedVia: "direct_portal", stage: "saved", tailoredCvJson: sampleCv, lastStageUpdateReason: "DEMO: Student saved a role and sample CV payload." },
  { id: id(5, 2), studentId: id(1, 3), jobId: id(4, 2), appliedVia: "college_tpo", stage: "applied", lastStageUpdateReason: "DEMO: Application submitted through the college placement office." },
  { id: id(5, 3), studentId: id(1, 2), jobId: id(4, 3), appliedVia: "college_tpo", stage: "oa_received", lastStageUpdateReason: "DEMO: Coding assessment invitation received." },
  { id: id(5, 4), studentId: id(1, 1), jobId: id(4, 4), appliedVia: "cold_outreach", stage: "interview_scheduled", lastStageUpdateReason: "DEMO: Interview scheduled after alumni introduction." },
  { id: id(5, 5), studentId: id(1, 2), jobId: id(4, 5), appliedVia: "direct_portal", stage: "offer_received", lastStageUpdateReason: "DEMO: Internship offer received." },
  { id: id(5, 6), studentId: id(1, 3), jobId: id(4, 6), appliedVia: "college_tpo", stage: "rejected", lastStageUpdateReason: "DEMO: Application not selected after assessment." },
] satisfies NewApplication[];

export const demoOutreach = [
  { id: id(6, 1), collegeName: demoCollege, companyId: id(2, 1), primaryContactId: id(3, 1), tpoStage: "lead_discovered_in_datalake", notes: "DEMO: VP alumnus discovered through student scouting." },
  { id: id(6, 2), collegeName: demoCollege, companyId: id(2, 2), primaryContactId: id(3, 3), tpoStage: "contacted", notes: "DEMO: Placement officer introduced the graduating cohort." },
  { id: id(6, 3), collegeName: demoCollege, companyId: id(2, 3), primaryContactId: id(3, 4), tpoStage: "jd_shared", notes: "DEMO: Platform internship description shared." },
  { id: id(6, 4), collegeName: secondDemoCollege, companyId: id(2, 2), primaryContactId: id(3, 3), tpoStage: "dates_finalized", notes: "DEMO: Campus interview dates agreed." },
  { id: id(6, 5), collegeName: secondDemoCollege, companyId: id(2, 3), primaryContactId: id(3, 4), tpoStage: "drive_completed", notes: "DEMO: Graduate hiring drive completed." },
] satisfies NewCollegeCompanyOutreach[];
