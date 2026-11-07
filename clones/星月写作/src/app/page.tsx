import { cookies } from "next/headers";
import { PublicApp } from "@/components/public/PublicApp";
import { sessionCookieName, verifySessionToken } from "@/lib/auth";

export default async function Home() {
  const cookieStore = await cookies();
  const authenticated = verifySessionToken(cookieStore.get(sessionCookieName)?.value);
  return <PublicApp authenticated={authenticated} />;
}
