import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sessionCookieName, verifySessionToken } from "@/lib/auth";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string | string[] }> }) {
  const cookieStore = await cookies();
  const authenticated = verifySessionToken(cookieStore.get(sessionCookieName)?.value);
  const errorValue = (await searchParams).error;
  const error = Array.isArray(errorValue) ? errorValue[0] : errorValue;
  redirect(authenticated ? "/#/books" : "/#/login" + (error ? "?error=" + encodeURIComponent(error) : ""));
}
