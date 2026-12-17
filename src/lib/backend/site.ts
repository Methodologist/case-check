/**
 * This site's public address, for links in alert and report emails. Uses the same rule as the
 * password-reset email (siteOrigin): AMPLIFY_APP_URL or SITE_URL from the environment, never the
 * request's Host header, which a caller could set to put their own site in the links.
 */
import { siteOrigin } from "./redirects";

export function siteUrl(request: Request): string {
  const { AMPLIFY_APP_URL, SITE_URL } = process.env;
  const origin = siteOrigin({ AMPLIFY_APP_URL, SITE_URL }, request.headers.get("host"));
  if (!origin) console.error("email links: set SITE_URL on this environment so links in emails have somewhere to go");
  return origin ?? "";
}
