/** Navigation only: no message is fetched or sent to an AI by opening this link. */
export function gmailActivityUrl(emailAddress:string|null,threadId?:string) {
  const url=new URL("https://mail.google.com/mail/");
  if(emailAddress)url.searchParams.set("authuser",emailAddress);
  url.hash=threadId&&/^[a-f0-9]{1,200}$/i.test(threadId)?`all/${threadId}`:"inbox";
  return url.toString();
}
