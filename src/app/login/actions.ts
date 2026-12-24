"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { safeNext, siteOrigin } from "@/lib/backend/redirects";
import { anonClient, signInOnServer, signOutOnServer } from "@/lib/backend/server";
import { verifySecondStep } from "@/lib/backend/two-factor";

const query = (parts: Record<string, string | null>) =>
  new URLSearchParams(Object.entries(parts).filter((e): e is [string, string] => !!e[1])).toString();

export async function signIn(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = safeNext(formData.get("next"));
  const result = await signInOnServer(email, password);
  if ("error" in result) redirect(`/login?${query({ error: result.error, next })}`);
  if (result.next === "code") redirect(`/login?${query({ step: "code", next })}`);
  redirect(next ?? "/checks");
}

/** The second step: a code from the authenticator app, or one of the backup codes. */
export async function signInCode(formData: FormData) {
  const next = safeNext(formData.get("next"));
  const method = formData.get("method") === "backup" ? "backup" : "app";
  const error = await verifySecondStep(method, String(formData.get("code") ?? ""), formData.get("trust") === "on");
  // Too long since the password: start again from it.
  if (error === "INVALID_TWO_FACTOR_COOKIE") redirect(`/login?${query({ error, next })}`);
  if (error) redirect(`/login?${query({ step: "code", error, next })}`);
  redirect(next ?? "/checks");
}

export async function signOut() {
  await signOutOnServer();
  redirect("/");
}

export async function requestReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim();
  const backend = anonClient();
  // The emailed link's address comes from configuration, never from the request's headers.
  const { AMPLIFY_APP_URL, SITE_URL } = process.env;
  const origin = siteOrigin({ AMPLIFY_APP_URL, SITE_URL }, (await headers()).get("host"));
  if (backend && !origin) {
    console.error("password reset: set SITE_URL on this environment so the emailed link has somewhere to go");
    redirect("/login?error=RESET_UNAVAILABLE");
  }
  if (backend && origin && email) {
    // Answers the same whether or not the address has an account, so neither does this page.
    await backend.auth.requestPasswordReset({ email, redirectTo: `${origin}/reset-password` });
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
