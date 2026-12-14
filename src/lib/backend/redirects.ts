/**
 * Where sign-in pages may send people. Both checks are pure so they can be tested without a request.
 */

const BASE = "http://site.invalid";

/**
 * The page to return to after sign-in, if it is a path on this site; otherwise null. Browsers drop
 * tabs and newlines inside a URL and read "\" as "/", so "/\t/evil.example" would become
 * "//evil.example", another site. Refuse those characters outright, then let the URL parser decide
 * where the rest leads.
 */
export function safeNext(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("/")) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return null;
  }
  return url.origin === BASE ? url.pathname + url.search + url.hash : null;
}

export interface SiteEnv {
  /** Set by Amplify on production and custom-environment deployments. */
  AMPLIFY_APP_URL?: string;
  /** Set by hand where Amplify doesn't provide it (the preview environment). */
  SITE_URL?: string;
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;

/**
 * This site's origin for links in emails (the password-reset link). It comes from configuration,
 * never from the request's Host or X-Forwarded-Host headers, which a caller can set to anything
 * and so point the emailed link at their own site. The one exception is a dev server on this
 * machine, where the host can only be localhost. Null when neither applies.
 */
export function siteOrigin(env: SiteEnv, requestHost: string | null): string | null {
  for (const configured of [env.AMPLIFY_APP_URL, env.SITE_URL]) {
    if (!configured) continue;
    try {
      const url = new URL(configured);
      if (url.protocol === "https:" || LOCAL_HOST.test(url.host)) return url.origin;
    } catch {
      // Not a URL; try the next one.
    }
  }
  const host = requestHost?.split(",")[0].trim() ?? "";
  return LOCAL_HOST.test(host) ? `http://${host}` : null;
}
