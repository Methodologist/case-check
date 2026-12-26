/**
 * Where a page's back link goes: the page it was opened from, passed as `?from=`, if that is one of this
 * site's own pages. Anything else (another site, a script, an unknown page) is ignored, so a link someone
 * sends can't make the back link lead off the site.
 */
const PAGES: [RegExp, string][] = [
  // The read-only demo's own pages.
  [/^\/demo\/pallets\/session\/[0-9a-f-]{36}$/i, "Session"],
  [/^\/demo\/pallets\/[0-9a-f-]{36}$/i, "Pallet"],
  [/^\/demo$/, "Pallets"],
  [/^\/pallets\/session\/[0-9a-f-]{36}$/i, "Session"],
  [/^\/pallets\/[0-9a-f-]{36}$/i, "Pallet"],
  [/^\/pallets$/, "Pallets"],
  [/^\/checks$/, "Saved checks"],
  [/^\/reports$/, "Reports"],
  [/^\/dashboard$/, "Dashboard"],
  [/^\/line$/, "Line"],
];

export interface BackLink {
  href: string;
  label: string;
}

export function backFrom(from: unknown): BackLink | null {
  if (typeof from !== "string" || from.length > 300 || !from.startsWith("/") || from.startsWith("//")) return null;
  const cut = from.indexOf("?");
  const [path, query] = cut < 0 ? [from, ""] : [from.slice(0, cut), from.slice(cut + 1)];
  // A query is kept only if it is plain name=value pairs (a page's filters).
  if (query && !/^[\w.-]+=[\w.%:-]*(&[\w.-]+=[\w.%:-]*)*$/.test(query)) return null;
  const page = PAGES.find(([re]) => re.test(path));
  return page ? { href: query ? `${path}?${query}` : path, label: page[1] } : null;
}

/** A link to `path` that tells the page it opens where to come back to. */
export const withFrom = (path: string, from: string) => `${path}?from=${encodeURIComponent(from)}`;
