import type { GmailMessage } from "./client";
import type { ReviewApplication } from "./review-contracts";

/** Keep the second pass small: no profiles, JDs, unrelated roles or whole threads. */
export function gmailReviewContext(message:GmailMessage,applications:ReviewApplication[]) {
  const email={threadId:message.threadId,subject:message.subject.slice(0,500),from:message.from.slice(0,500),body:message.body.slice(0,10_000)};
  const source=`${email.subject}\n${email.from}\n${email.body}`.toLowerCase();
  const relevant=applications.filter((app)=>app.threadId===message.threadId||source.includes(app.companyName.toLowerCase()));
  return {message:email,applications:relevant.slice(0,12).map((app)=>({id:app.id,companyName:app.companyName.slice(0,300),roleTitle:app.roleTitle.slice(0,300),threadId:app.threadId}))};
}
