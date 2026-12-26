/**
 * The read-only demo lives under /demo: the same pallet, session and check pages, reading the demo owner's
 * records, with nothing that changes them. These turn a page's own links into the demo's, so the same page
 * code serves both. Safe in the browser (no secrets, no data).
 */
export const DEMO = "/demo";

export const isDemoPath = (path: string | null | undefined): boolean => !!path && (path === DEMO || path.startsWith(`${DEMO}/`));

/** The demo's address for one of the site's own links; links the demo has no page for are left as they are. */
export function demoHref(href: string): string {
  const cut = href.search(/[?#]/);
  const [path, rest] = cut < 0 ? [href, ""] : [href.slice(0, cut), href.slice(cut)];
  if (path === "/pallets") return `${DEMO}${rest}`;
  if (path.startsWith("/pallets/") || path.startsWith("/checks/")) return `${DEMO}${path}${rest}`;
  if (path.startsWith("/api/checks/")) return `/api${DEMO}${path.slice(4)}${rest}`;
  return href;
}

/** A page's link maker: unchanged for the owner, the demo's address in the demo. */
export const linkFor = (demo: boolean) => (demo ? demoHref : (href: string) => href);
