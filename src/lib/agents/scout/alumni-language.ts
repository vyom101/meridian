/** One vocabulary for routing and scope; never rewrite stored queries or evidence. */
export const alumniNounPattern = "(?:alumni|alumnis|alumnus|alumna|alumnae|alumini)";
const noun = new RegExp("\\b" + alumniNounPattern + "\\b", "i");
const nouns = new RegExp("\\b" + alumniNounPattern + "\\b", "gi");
export const hasAlumniRequest = (query: string) => noun.test(query);
export const normalizeAlumniWording = (query: string) => query.replace(nouns, "alumni");
