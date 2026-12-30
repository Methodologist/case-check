"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { LocalTime } from "@/components/local-time";
import type { AccessKey, AlertContact, NotifyOn } from "@/lib/checks/settings";
import type { LineProfile } from "@/lib/plc/profile";
import { setVoiceSetting, useVoiceSetting } from "@/components/voice/voice-setting";
import { Lines } from "./lines";
import { TwoFactor } from "./two-factor";

const field = "border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900";
const button = "border border-zinc-300 px-3 py-1 disabled:opacity-50 dark:border-zinc-700";
const primary = "bg-foreground px-3 py-1 font-medium text-background disabled:opacity-50";

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status}).`);
  return body as T;
}

export function SettingsClient({
  initialKeys,
  initialContacts,
  twoFactor,
  initialLines,
  lineNames,
}: {
  initialKeys: AccessKey[];
  initialContacts: AlertContact[];
  /** Whether this user has two-factor on; null if it couldn't be read. */
  twoFactor: boolean | null;
  /** Each line's PLC profile; null if they couldn't be read. */
  initialLines: LineProfile[] | null;
  /** The line names the pallets use, for suggestions. */
  lineNames: string[];
}) {
  const [secured, setSecured] = useState(twoFactor);
  return (
    <>
      <TwoFactor on={secured} onChange={setSecured} />
      <Voice />
      <Contacts initial={initialContacts} />
      {initialLines ? (
        <Lines initial={initialLines} names={lineNames} />
      ) : (
        <p className="panel p-5 text-sm text-zinc-500">Lines and PLC connections couldn&apos;t be loaded right now.</p>
      )}
      <Keys initial={initialKeys} needCode={secured !== false} />
    </>
  );
}

/** The voice assistant's switches: kept on this device, so each phone decides for itself. */
function Voice() {
  const enabled = useVoiceSetting("enabled");
  const speak = useVoiceSetting("speak");
  return (
    <section aria-labelledby="voice" className="panel flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 id="voice" className="text-xl font-semibold tracking-tight">
          Voice questions
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          A mic button in the corner of every page: tap it and ask about your pallets and checks, such as &ldquo;How did the line run last
          night?&rdquo;. Claude answers from your own saved checks only, and can&apos;t change anything. Your words are turned into text by
          this browser&apos;s speech recognition, which may send the audio to Google, Microsoft or Apple. Browsers without one (Opera, Brave,
          Firefox) use a small speech model on this device instead, downloaded once (about 44 MB), and the audio stays here. Typing works too.
          On this device only.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={enabled} onChange={(e) => setVoiceSetting("enabled", e.target.checked)} className="size-4" />
        Show the mic button
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={speak}
          disabled={!enabled}
          onChange={(e) => setVoiceSetting("speak", e.target.checked)}
          className="size-4"
        />
        Read answers aloud
      </label>
    </section>
  );
}

/** This site's address, for the setup commands (a placeholder while rendering on the server). */
const noSubscribe = () => () => {};
function useOrigin() {
  return useSyncExternalStore(noSubscribe, () => window.location.origin, () => "https://<this site>");
}

function Contacts({ initial }: { initial: AlertContact[] }) {
  const [contacts, setContacts] = useState<AlertContact[]>(initial);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [notifyOn, setNotifyOn] = useState<NotifyOn>("fail");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setContacts((await call<{ contacts: AlertContact[] }>("/api/contacts")).contacts);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const add = () =>
    act(async () => {
      await call("/api/contacts", { method: "POST", body: JSON.stringify({ email, name: name || null, notifyOn }) });
      setEmail("");
      setName("");
    });

  return (
    <section aria-labelledby="contacts" className="panel flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 id="contacts" className="text-xl font-semibold tracking-tight">
          Alert emails
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          A failed check (or one to review, if chosen) emails these people its photo and reasons. Further problems on the same pallet
          within 10 minutes wait for the next email, so one bad pallet doesn&apos;t flood inboxes. Shift reports go to everyone with
          reports on.
        </p>
      </div>

      {contacts.length === 0 && <p className="text-sm text-zinc-500">No one is on the list yet.</p>}
      {contacts.length > 0 && (
        <ul className="flex flex-col divide-y divide-hairline text-sm">
          {contacts.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="min-w-0 flex-1 truncate">
                {c.name ? <span className="font-medium">{c.name} </span> : null}
                <span className="text-zinc-600 dark:text-zinc-400">{c.email}</span>
              </span>
              <select
                aria-label={`What ${c.email} is emailed about`}
                value={c.notifyOn}
                disabled={busy}
                onChange={(e) => void act(() => call(`/api/contacts/${c.id}`, { method: "PATCH", body: JSON.stringify({ notifyOn: e.target.value }) }))}
                className={field}
              >
                <option value="fail">Failures</option>
                <option value="review">Failures and reviews</option>
              </select>
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={c.reports}
                  disabled={busy}
                  onChange={(e) => void act(() => call(`/api/contacts/${c.id}`, { method: "PATCH", body: JSON.stringify({ reports: e.target.checked }) }))}
                />
                Reports
              </label>
              <button type="button" disabled={busy} onClick={() => void act(() => call(`/api/contacts/${c.id}`, { method: "DELETE" }))} className={button}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <form
        className="flex flex-wrap items-end gap-2 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label className="flex flex-col gap-1">
          Email
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={`${field} w-56`} />
        </label>
        <label className="flex flex-col gap-1">
          Name (optional)
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={`${field} w-40`} />
        </label>
        <label className="flex flex-col gap-1">
          Email about
          <select value={notifyOn} onChange={(e) => setNotifyOn(e.target.value as NotifyOn)} className={field}>
            <option value="fail">Failures</option>
            <option value="review">Failures and reviews</option>
          </select>
        </label>
        <button type="submit" disabled={busy || !email} className={primary}>
          Add
        </button>
      </form>
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
    </section>
  );
}

function Keys({ initial, needCode }: { initial: AccessKey[]; needCode: boolean }) {
  const [keys, setKeys] = useState<AccessKey[]>(initial);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const origin = useOrigin();

  const load = useCallback(async () => {
    try {
      setKeys((await call<{ keys: AccessKey[] }>("/api/keys")).keys);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  async function make() {
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const { key } = await call<{ key: string }>("/api/keys", { method: "POST", body: JSON.stringify({ name, ...(needCode ? { code } : {}) }) });
      setFresh(key);
      setName("");
      setCode("");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    setError(null);
    try {
      await call(`/api/keys/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const shown = fresh ?? "<your key>";
  const claudeCode = `claude mcp add --transport http case-check ${origin}/api/mcp --header "Authorization: Bearer ${shown}"`;
  const desktop = JSON.stringify(
    {
      mcpServers: {
        // The header goes in through env: Claude Desktop on Windows splits args at spaces.
        "case-check": {
          command: "npx",
          args: ["-y", "mcp-remote", `${origin}/api/mcp`, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${shown}` },
        },
      },
    },
    null,
    2,
  );

  return (
    <section aria-labelledby="keys" className="panel flex flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <h2 id="keys" className="text-xl font-semibold tracking-tight">
          Access keys
        </h2>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          A key lets Claude, or another system, read your saved checks and pallets. It can only read, never change. Anyone
          holding it can read your records, so keep it like a password and revoke it when it&apos;s no longer needed.
        </p>
      </div>

      {keys.length > 0 && (
        <ul className="flex flex-col divide-y divide-hairline text-sm">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{k.name}</span>{" "}
                <code className="text-zinc-500">{k.prefix}…</code>
              </span>
              <span className="text-zinc-600 dark:text-zinc-400">
                {k.revokedAt ? (
                  <>
                    Revoked <LocalTime iso={k.revokedAt} withDate />
                  </>
                ) : k.lastUsedAt ? (
                  <>
                    Last used <LocalTime iso={k.lastUsedAt} withDate />
                  </>
                ) : (
                  "Never used"
                )}
              </span>
              {!k.revokedAt && (
                <button type="button" disabled={busy} onClick={() => void revoke(k.id)} className={button}>
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form
        className="flex flex-wrap items-end gap-2 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <label className="flex flex-col gap-1">
          Name the key after where it&apos;s used
          <input required maxLength={60} value={name} placeholder="Claude on my laptop" onChange={(e) => setName(e.target.value)} className={`${field} w-64`} />
        </label>
        {needCode && (
          <label className="flex flex-col gap-1">
            Code from your app
            <input inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} className={`${field} w-32`} />
          </label>
        )}
        <button type="submit" disabled={busy || !name.trim()} className={primary}>
          Make a key
        </button>
      </form>

      {fresh && (
        <div role="status" className="flex flex-col gap-2 border border-amber-500/50 p-3 text-sm">
          <p className="font-medium">Copy this key now. It won&apos;t be shown again.</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all bg-zinc-100 px-2 py-1 dark:bg-zinc-900">{fresh}</code>
            <button
              type="button"
              className={button}
              onClick={() => void navigator.clipboard.writeText(fresh).then(() => setCopied(true), () => setCopied(false))}
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <button type="button" className="text-zinc-500 underline" onClick={() => setFresh(null)}>
              Hide
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}

      <div className="flex flex-col gap-3 text-sm">
        <h3 className="font-medium">Ask Claude about your line</h3>
        <p className="text-zinc-600 dark:text-zinc-400">
          With a key, Claude can answer questions such as &ldquo;which pallets had a failed layer today?&rdquo; from your
          real checks. In Claude Code, run:
        </p>
        <pre className="overflow-x-auto bg-zinc-100 p-3 text-xs dark:bg-zinc-900">{claudeCode}</pre>
        <p className="text-zinc-600 dark:text-zinc-400">
          In Claude Desktop, add this to <code>claude_desktop_config.json</code> (Settings, Developer, Edit config) and
          restart it. It needs Node.js installed.
        </p>
        <pre className="overflow-x-auto bg-zinc-100 p-3 text-xs dark:bg-zinc-900">{desktop}</pre>
        <h3 className="mt-2 font-medium">Read it from other systems</h3>
        <p className="text-zinc-600 dark:text-zinc-400">
          The same key reads the records as JSON or CSV. <code>/api/v1/signal</code> gives the newest check as PASS, HOLD,
          REJECT or IDLE, for a PLC, stack light or reject gate to poll.
        </p>
        <pre className="overflow-x-auto bg-zinc-100 p-3 text-xs dark:bg-zinc-900">
          {[
            `curl -H "Authorization: Bearer ${shown}" "${origin}/api/v1/checks?verdict=fail&from=2026-12-15T06:00:00Z"`,
            `curl -H "Authorization: Bearer ${shown}" "${origin}/api/v1/checks?format=csv" -o checks.csv`,
            `curl -H "Authorization: Bearer ${shown}" "${origin}/api/v1/pallets/OUT-1215-0800"`,
            `curl -H "Authorization: Bearer ${shown}" "${origin}/api/v1/signal?maxAge=60"`,
          ].join("\n")}
        </pre>
        {!fresh && <p className="text-zinc-500">Make a key above and these fill in with it.</p>}
      </div>
    </section>
  );
}
