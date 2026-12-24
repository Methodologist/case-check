/**
 * A case's code, as the drawing, the reasons and the saved layout call it: the photo check's own
 * code ("2-3": layer 2, grid position 3) or, on checks made before cases had codes, its place in
 * photo order (1, 2, 3).
 */
export const caseName = (check: { names?: string[] }, i: number): string => check.names?.[i] ?? String(i + 1);
