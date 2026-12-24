"use client";

/**
 * Two-factor sign-in, turned on by each user for themselves: password, scan the QR code, confirm a
 * first code, keep the backup codes. The QR code is drawn here in the page, never by another
 * service, because it holds the secret.
 */
import { useState } from "react";
import { setupKey, type TwoFactorInput } from "@/lib/checks/two-factor";

const field = "rounded border border-zinc-300 px-2 py-1 text-base dark:border-zinc-700 dark:bg-zinc-900";
const button = "rounded-md border border-zinc-300 px-3 py-1 disabled:opacity-50 dark:border-zinc-700";
const primary = "rounded-md bg-foreground px-3 py-1 font-medium text-background disabled:opacity-50";

interface Setup {
  uri: string;
  backupCodes: string[];
  qr: { size: number; path: string };
}

async function post<T>(input: TwoFactorInput): Promise<T> {
  const res = await fetch("/api/two-factor", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status}).`);
  return body as T;
}

/** The QR code as one SVG path of dark squares. */
async function drawQr(text: string): Promise<Setup["qr"]> {
  const { encode } = await import("uqr");
  const { size, data } = encode(text, { ecc: "M", border: 4 });
  return { size, path: data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x} ${y}h1v1h-1z`] : []))).join("") };
}

export function TwoFactor({ on, onChange }: { on: boolean | null; onChange: (on: boolean) => void }) {
  const [asking, setAsking] = useState<"backupCodes" | "turnOff" | null>(null);
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const start = () =>
    act(async () => {
      const r = await post<{ uri: string; backupCodes: string[] }>({ action: "start", password });
      setSetup({ ...r, qr: await drawQr(r.uri) });
      setPassword("");
      setCodes(null);
    });

  const confirm = (s: Setup) =>
    act(async () => {
      await post({ action: "confirm", code });
      setCodes(s.backupCodes);
      setCopied(false);
      setSetup(null);
      setCode("");
      onChange(true);
    });

  const withPassword = () =>
    act(async () => {
      if (asking === "turnOff") {
        await post({ action: "turnOff", password });
        setCodes(null);
        onChange(false);
      } else {
        setCodes((await post<{ backupCodes: string[] }>({ action: "backupCodes", password })).backupCodes);
        setCopied(false);
      }
      setAsking(null);
      setPassword("");
    });

  const ask = (what: typeof asking) => {
    setAsking(what);
    setPassword("");
    setError(null);
  };

  const passwordField = (label: string) => (
    <label className="flex flex-col gap-1">
      {label}
      <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={`${field} w-56`} />
    </label>
  );

  return (
    <section aria-labelledby="two-factor" className="panel flex flex-col gap-4 p-5 text-sm">
      <div className="flex flex-col gap-1">
        <h2 id="two-factor" className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
          Two-factor sign-in
          {on !== null && (
            <span className={`rounded-full border px-2 text-xs font-medium ${on ? "border-good text-good" : "border-zinc-300 text-zinc-500 dark:border-zinc-700"}`}>
              {on ? "On" : "Off"}
            </span>
          )}
        </h2>
        <p className="text-zinc-600 dark:text-zinc-400">
          With this on, signing in takes your password and a 6-digit code from an authenticator app such as Google
          Authenticator, so a stolen password isn&apos;t enough. Access keys don&apos;t use sign-in, so they keep working without a code; making a
          new one asks for it.
        </p>
      </div>

      {on === null && <p className="text-amber-700 dark:text-amber-400">Whether it&apos;s on couldn&apos;t be read just now. Reload to try again.</p>}

      {on === false && !setup && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          {passwordField("Your password")}
          <button type="submit" disabled={busy || !password} className={primary}>
            Set up two-factor
          </button>
        </form>
      )}

      {setup && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void confirm(setup);
          }}
        >
          <div className="flex flex-wrap items-start gap-4">
            <svg viewBox={`0 0 ${setup.qr.size} ${setup.qr.size}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges" className="size-48 rounded bg-white">
              <path d={setup.qr.path} fill="#000" />
            </svg>
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-2">
              <p>
                <strong>1.</strong> In your authenticator app, add an account and scan this code.
              </p>
              <p className="text-zinc-600 dark:text-zinc-400">
                Is the app on this phone?{" "}
                <a href={setup.uri} className="underline">
                  Open it there
                </a>
                , or type in this key:
              </p>
              <code className="break-words rounded bg-zinc-100 px-2 py-1 dark:bg-zinc-900">{setupKey(setup.uri)}</code>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              <span>
                <strong>2.</strong> Type the 6 digits it shows
              </span>
              <input inputMode="numeric" autoComplete="one-time-code" required maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className={`${field} w-36 tracking-widest`} />
            </label>
            <button type="submit" disabled={busy || code.replace(/\s/g, "").length !== 6} className={primary}>
              Turn on
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setSetup(null);
                setCode("");
                setError(null);
              }}
              className="px-1 py-1 text-zinc-500 underline"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {codes && (
        <div role="status" className="flex flex-col gap-2 rounded-md border border-amber-500/50 p-3">
          <p className="font-medium">Save these backup codes now. They won&apos;t be shown again.</p>
          <p className="text-zinc-600 dark:text-zinc-400">
            Each one signs you in once without your phone. Losing both the phone and these codes could lock you out, so keep them
            somewhere other than the phone.
          </p>
          <ul className="grid w-fit grid-cols-2 gap-x-6 gap-y-1 font-mono">
            {codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="flex items-center gap-2">
            <button type="button" className={button} onClick={() => void navigator.clipboard.writeText(codes.join("\n")).then(() => setCopied(true), () => setCopied(false))}>
              {copied ? "Copied" : "Copy"}
            </button>
            <button type="button" className="text-zinc-500 underline" onClick={() => setCodes(null)}>
              I&apos;ve saved them
            </button>
          </div>
        </div>
      )}

      {on && !asking && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => ask("backupCodes")} className={button}>
            New backup codes
          </button>
          <button type="button" disabled={busy} onClick={() => ask("turnOff")} className={`${button} text-critical`}>
            Turn off
          </button>
        </div>
      )}
      {on && asking && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void withPassword();
          }}
        >
          {passwordField(asking === "turnOff" ? "Your password, to turn it off" : "Your password, to replace the old codes")}
          <button type="submit" disabled={busy || !password} className={primary}>
            {asking === "turnOff" ? "Turn off" : "Make new codes"}
          </button>
          <button type="button" disabled={busy} onClick={() => ask(null)} className="px-1 py-1 text-zinc-500 underline">
            Cancel
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  );
}
