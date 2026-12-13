"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { anonClient, signInOnServer, signOutOnServer } from "@/lib/backend/server";

/** Only a path on this site, so a crafted link can't send someone elsewhere after sign-in. */
function safeNext(v: FormDataEntryValue | null): string | null {
  const s = typeof v === "string" ? v : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : null;
}

export async function signIn(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = safeNext(formData.get("next"));
  const result = await signInOnServer(email, password);
  if ("error" in result) {
    redirect(`/login?error=${encodeURIComponent(result.error)}${next ? `&next=${encodeURIComponent(next)}` : ""}`);
  }
  const { name, value, options } = result.cookie;
  (await cookies()).set(name, value, options);
  redirect(next ?? "/checks");
}

export async function signOut() {
  const names = await signOutOnServer();
  const jar = await cookies();
  // A __Host- cookie is only replaced by one with the same Secure and Path, so clear it that way.
  for (const n of names) jar.set(n, "", { maxAge: 0, path: "/", secure: n.startsWith("__"), httpOnly: true, sameSite: "lax" });
  redirect("/");
}

/** This site's own origin, from the request (the emailed link comes back here). */
async function siteOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto.split(",")[0]}://${host.split(",")[0]}`;
}

export async function requestReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const backend = anonClient();
  if (backend && email) {
    // Answers the same whether or not the address has an account, so neither does this page.
    await backend.auth.requestPasswordReset({ email, redirectTo: `${await siteOrigin()}/reset-password` });
  }
  redirect("/login?reset=sent");
}

export async function resetPassword(formData: FormData) {
  const token = String(formData.get("token") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  const back = (error: string) => redirect(`/reset-password?token=${encodeURIComponent(token)}&error=${error}`);
  if (password !== confirm) back("MISMATCH");
  if (password.length < 12) back("TOO_SHORT");
  const backend = anonClient();
  if (!backend) back("NO_BACKEND");
  const { error } = await backend!.auth.resetPassword({ token, newPassword: password });
  if (error) back(encodeURIComponent(String(error.code ?? "FAILED")));
  redirect("/login?reset=done");
}
