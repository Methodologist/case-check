/**
 * The sign-in service's cookies, passed on to this site's visitors. The browser never talks to the
 * service directly, so whatever it sets has to be set again here: the session, the ten-minute note
 * that a password was right and a code is still needed (two_factor), and a trusted browser
 * (trust_device). Pure, so it can be tested without a request.
 */
export interface AuthCookie {
  name: string;
  value: string;
  options: { httpOnly: true; secure: boolean; sameSite: "lax"; path: "/"; maxAge?: number };
}

const OURS = /amplifygen3\.(session_token|two_factor|trust_device)$/;
export const isAuthCookie = (name: string): boolean => OURS.test(name);
export const isSessionCookie = (name: string): boolean => name.endsWith("amplifygen3.session_token");

/**
 * What to set on our own response for the service's Set-Cookie lines. A deployed service first
 * clears stale variants of a cookie and then sets the real one, so a line with a value wins over a
 * clearing line of the same name. A cookie is only cleared if this browser sent it (`have`).
 */
export function cookieChanges(setCookies: readonly string[], have: readonly string[]): AuthCookie[] {
  const out = new Map<string, AuthCookie>();
  for (const line of setCookies) {
    const [pair, ...attributes] = line.split(";");
    const eq = pair.indexOf("=");
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!isAuthCookie(name)) continue;
    // A __Host- cookie is only replaced by one with the same Secure and Path, so clear it that way.
    const options = { httpOnly: true, secure: name.startsWith("__"), sameSite: "lax", path: "/" } as const;
    if (!value) {
      if (!out.has(name) && have.includes(name)) out.set(name, { name, value: "", options: { ...options, maxAge: 0 } });
      continue;
    }
    const maxAge = Number(attributes.find((a) => a.trim().toLowerCase().startsWith("max-age="))?.split("=")[1]);
    // The value arrives percent-encoded and Next.js encodes it again, so decode it first.
    out.set(name, { name, value: decodeURIComponent(value), options: { ...options, ...(maxAge > 0 ? { maxAge } : {}) } });
  }
  return [...out.values()];
}
