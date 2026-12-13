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

export interface SessionCookie {
  name: string;
  value: string;
  options: { httpOnly: true; secure: boolean; sameSite: "lax"; path: "/"; maxAge?: number };
}

/**
 * Signs in with email and password and returns the backend's session cookie for the caller to set
 * on its own response, so later requests to this site carry the session.
 */
export async function signInOnServer(email: string, password: string): Promise<{ cookie: SessionCookie } | { error: string }> {
  const env = backendEnv();
  if (!env) return { error: "NO_BACKEND" };
  let answer: Response;
  try {
    answer = await fetch(`${env.url}/auth/sign-in/email`, {
      method: "POST",
      headers: { apikey: env.key, "content-type": "application/json", origin: new URL(env.url).origin },
      body: JSON.stringify({ email, password }),
      cache: "no-store",
    });
  } catch {
    return { error: "UNREACHABLE" };
  }
  if (!answer.ok) {
    const body = (await answer.json().catch(() => ({}))) as { code?: unknown };
    return { error: String(body.code ?? answer.status) };
  }
  for (const line of answer.headers.getSetCookie()) {
    const [pair, ...attributes] = line.split(";");
    const name = pair.slice(0, pair.indexOf("=")).trim();
    const value = pair.slice(pair.indexOf("=") + 1);
    // A deployed backend first clears stale variants (empty value): take the one with a value.
    if (!name.endsWith("amplifygen3.session_token") || !value) continue;
    const maxAge = attributes.find((a) => a.trim().toLowerCase().startsWith("max-age="))?.split("=")[1];
    return {
      cookie: {
        name,
        // The value arrives percent-encoded and Next.js encodes it again, so decode it first.
        value: decodeURIComponent(value),
        options: { httpOnly: true, secure: name.startsWith("__"), sameSite: "lax", path: "/", maxAge: Number(maxAge) || undefined },
      },
    };
  }
  return { error: "NO_SESSION_COOKIE" };
}

/** Ends the session on the backend and returns the names of the cookies to clear. */
export async function signOutOnServer(): Promise<string[]> {
  const env = backendEnv();
  const jar = await cookies();
  const names = jar
    .getAll()
    .map((c) => c.name)
    .filter((n) => n.endsWith("amplifygen3.session_token"));
  if (env && names.length) {
    const header = names.map((n) => `${n}=${encodeURIComponent(jar.get(n)!.value)}`).join("; ");
    await fetch(`${env.url}/auth/sign-out`, {
      method: "POST",
      headers: { apikey: env.key, cookie: header, origin: new URL(env.url).origin, "content-type": "application/json" },
      body: "{}",
      cache: "no-store",
    }).catch(() => undefined);
  }
  return names;
}

/** A client with no user: for the password-reset calls, which work signed out. */
export function anonClient(): BackendClient | null {
  const env = backendEnv();
  return env ? createClient(env.url, env.key) : null;
}
