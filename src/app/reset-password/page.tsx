import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { resetPassword } from "../login/actions";

export const metadata: Metadata = { title: "Set a password" };

const ERRORS: Record<string, string> = {
  MISMATCH: "The two passwords don't match.",
  TOO_SHORT: "Use at least 12 characters.",
  INVALID_TOKEN: "This link has expired or was already used. Ask for a new one from the sign-in page.",
  NO_BACKEND: "Sign-in isn't set up on this server.",
};

const input = "rounded-md border border-zinc-300 px-3 py-2 dark:border-zinc-700 dark:bg-zinc-900";

export default function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Set a password</h1>
      <Suspense fallback={null}>
        <ResetForm searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function ResetForm({ searchParams }: { searchParams: PageProps<"/reset-password">["searchParams"] }) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const error = typeof sp.error === "string" ? sp.error : undefined;
  if (!token) {
    return (
      <p>
        This page needs the link from the email. <Link href="/login" className="underline">Ask for one on the sign-in page.</Link>
      </p>
    );
  }
  return (
    <>
      {error && (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {ERRORS[error] ?? `That didn't work (${error}).`}
        </p>
      )}
      <form action={resetPassword} className="flex flex-col gap-3">
        <input type="hidden" name="token" value={token} />
        <label className="flex flex-col gap-1 text-sm">
          New password (at least 12 characters)
          <input name="password" type="password" autoComplete="new-password" minLength={12} required className={input} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          The same again
          <input name="confirm" type="password" autoComplete="new-password" minLength={12} required className={input} />
        </label>
        <button type="submit" className="rounded-md bg-foreground px-4 py-2 font-medium text-background hover:opacity-90">
          Set password
        </button>
      </form>
    </>
  );
}
