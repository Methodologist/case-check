/**
 * Server-side access to the Amplify Gen 3 backend (Postgres + sign-in). Server code only: the
 * pages and route handlers call these; the browser never talks to the backend directly.
 *
 * Every deployment carries AMPLIFY_BACKEND_URL and AMPLIFY_BACKEND_PUBLISHABLE_KEY; for `next dev`
 * they go in .env.local. Neither is a secret: the publishable key only lets a caller act as
 * `anon` or as the signed-in user, and the table's row-level security decides what that user sees.
 */
import { cookies } from "next/headers";
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { type BackendClient, createClient } from "@aws-amplifygen3/backend-client-js";
import { cookieChanges, isAuthCookie, isSessionCookie } from "./auth-cookies";

export interface BackendEnv {
  url: string;
  key: string;
}

/** The backend's URL and key, or null when the app runs without a backend (sample data only). */
export function backendEnv(): BackendEnv | null {
  const url = process.env.AMPLIFY_BACKEND_URL;
  const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  return url && key ? { url, key } : null;
}

export interface SignedIn {
  userId: string;
  email: string | null;
  /** A Data API client that acts as this user, so row-level security applies to them. */
  db: BackendClient;
}

/** The user signed in on this request (from the session cookie), or null. */
export async function getSignedIn(): Promise<SignedIn | null> {
  // Read the request first, even with no backend, so pages using this always render per request.
  const jar = await cookies();
  const env = backendEnv();
  if (!env) return null;
  if (!jar.getAll().some((c) => c.name.endsWith("amplifygen3.session_token"))) return null;
  const auth = createServerAuth({ baseUrl: `${env.url}/auth`, publishableKey: env.key, cookies: jar });
  const { data } = await auth.getSession();
  const session = data.session;
  if (!session) return null;
  const token = session.access_token;
  return {
    userId: session.user.id,
    email: session.user.email ?? null,
    db: createClient(env.url, env.key, { webTokenProvider: () => token }),
  };
}

type AuthAnswer = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

/**
 * One POST to the sign-in service as this browser: sends its sign-in cookies along and passes on
 * the ones that come back. Only for server actions and route handlers, which may set cookies.
 */
export async function authPost(path: string, body: unknown): Promise<AuthAnswer> {
  const env = backendEnv();
  if (!env) return { ok: false, error: "NO_BACKEND" };
  const jar = await cookies();
  const have = jar.getAll().filter((c) => isAuthCookie(c.name));
  let answer: Response;
  try {
    answer = await fetch(`${env.url}/auth${path}`, {
      method: "POST",
      headers: {
        apikey: env.key,
        "content-type": "application/json",
        origin: new URL(env.url).origin,
        ...(have.length ? { cookie: have.map((c) => `${c.name}=${encodeURIComponent(c.value)}`).join("; ") } : {}),
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    return { ok: false, error: "UNREACHABLE" };
  }
  const out = (await answer.json().catch(() => ({}))) as Record<string, unknown> | null;
  if (!answer.ok) return { ok: false, error: String(out?.code ?? answer.status) };
  for (const c of cookieChanges(answer.headers.getSetCookie(), have.map((h) => h.name))) jar.set(c.name, c.value, c.options);
  return { ok: true, body: out ?? {} };
}

/**
 * Signs in with email and password. "code" means the password was right but this user has
 * two-factor on and this browser isn't trusted: there is no session until verifySecondStep.
 */
export async function signInOnServer(email: string, password: string): Promise<{ next: "done" | "code" } | { error: string }> {
  const answer = await authPost("/sign-in/email", { email, password });
  if (!answer.ok) return { error: answer.error };
  return { next: answer.body.twoFactorRedirect === true ? "code" : "done" };
}

/** Ends the session on the backend, and in this browser even if the backend can't be reached. A trusted browser stays trusted. */
export async function signOutOnServer(): Promise<void> {
  await authPost("/sign-out", {});
  const jar = await cookies();
  for (const { name } of jar.getAll()) {
    // A __Host- cookie is only replaced by one with the same Secure and Path, so clear it that way.
    if (isSessionCookie(name)) jar.set(name, "", { maxAge: 0, path: "/", secure: name.startsWith("__"), httpOnly: true, sameSite: "lax" });
  }
}

/** A client with no user: for the password-reset calls, which work signed out. */
export function anonClient(): BackendClient | null {
  const env = backendEnv();
  return env ? createClient(env.url, env.key) : null;
}
