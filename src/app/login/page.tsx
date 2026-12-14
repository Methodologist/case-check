import type { Metadata } from "next";
import { Suspense } from "react";
import { backendEnv } from "@/lib/backend/server";
import { requestReset, signIn } from "./actions";

export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don't match an account.",
  UNREACHABLE: "The sign-in server can't be reached. Try again in a moment.",
  NO_BACKEND: "Sign-in isn't set up on this server.",
  RESET_UNAVAILABLE: "Password reset isn't set up on this server yet.",
};

const input = "rounded-md border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900";
const button = "rounded-md bg-foreground px-4 py-2 font-medium text-background hover:opacity-90";

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          Signing in lets the camera page save checks. The checks themselves run on the phone either way.
        </p>
      </header>
      <Suspense fallback={null}>
        <LoginForms searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function LoginForms({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
  const error = one(sp.error);
  const reset = one(sp.reset);
  const next = one(sp.next) ?? "";

  if (!backendEnv()) return <p className="text-amber-700 dark:text-amber-400">{ERRORS.NO_BACKEND}</p>;
  return (
    <>
      {error && (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {ERRORS[error] ?? `Sign-in failed (${error}).`}
        </p>
      )}
      {reset === "sent" && (
        <p role="status" className="text-emerald-700 dark:text-emerald-400">
          If that address has an account, a &quot;Reset your password&quot; email is on its way. The link works for an hour.
        </p>
      )}
      {reset === "done" && (
        <p role="status" className="text-emerald-700 dark:text-emerald-400">
          Password set. Sign in with it below.
        </p>
      )}
      <form action={signIn} className="flex flex-col gap-3">
        <input type="hidden" name="next" value={next} />
        <label className="flex flex-col gap-1 text-sm">
          Email
          <input name="email" type="email" autoComplete="username" required className={input} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Password
          <input name="password" type="password" autoComplete="current-password" required className={input} />
        </label>
        <button type="submit" className={button}>
          Sign in
        </button>
      </form>
      <details className="text-sm">
        <summary className="cursor-pointer text-zinc-600 dark:text-zinc-400">Forgot your password, or setting one for the first time?</summary>
        <form action={requestReset} className="mt-3 flex flex-col gap-3">
          <label className="flex flex-col gap-1">
            Email
            <input name="email" type="email" autoComplete="username" required className={input} />
          </label>
          <button type="submit" className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">
            Email me a link to set a password
          </button>
        </form>
      </details>
      <p className="text-sm text-zinc-500">There is no sign-up: this prototype has one account.</p>
    </>
  );
}
