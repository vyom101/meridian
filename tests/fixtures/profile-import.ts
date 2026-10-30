export const cvText = `Asha Rao
GitHub: https://github.com/asha-rao
LinkedIn: https://www.linkedin.com/in/asha-rao
EDUCATION
Example Institute of Technology
B.Tech Computer Engineering, Expected 2027
CGPA: 8.70/10
SKILLS
TypeScript, React, PostgreSQL
EXPERIENCE
Acme Labs — Software Intern
June 2025 – August 2025
Built a React application with PostgreSQL.
CERTIFICATIONS
Cloud Practitioner, Example Academy, September 2025`;

export function importedCv() {
  return {
    fullName: "Asha Rao", collegeName: "Example Institute of Technology", graduationYear: 2027,
    cgpa: 8.7, githubUsername: "asha-rao", linkedinUrl: "https://www.linkedin.com/in/asha-rao",
    skills: ["TypeScript", "React", "PostgreSQL"],
    education: [{ institution: "Example Institute of Technology", degree: "B.Tech Computer Engineering", graduation_year: 2027, graduation_year_evidence: "Example Institute of Technology\nB.Tech Computer Engineering, Expected 2027", cgpa: 8.7 }],
    past_experience: [{ company: "Acme Labs", title: "Software Intern", start_date: "June 2025", end_date: "August 2025", is_current: false, bullets: ["Built a React application with PostgreSQL."] }],
    certificates: [{ name: "Cloud Practitioner", issuer: "Example Academy", issued_at: "September 2025", credential_url: null }],
  };
}

export const student = { userId: "10000000-0000-4000-8000-000000000001", role: "student" as const };
export const blankProfile = { fullName: "Asha", collegeName: "", graduationYear: null, cgpa: null, githubUsername: null, linkedinUrl: null, skills: [], education: [], past_experience: [], certificates: [], collegeSharing: false };
