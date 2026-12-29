"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { isDemoPath } from "@/lib/demo-paths";
import { useVoiceSetting } from "./voice-setting";

/**
 * Ask about your checks by voice: a mic button in the corner (once turned on in Settings). Tap it, ask,
 * and the answer appears and is read aloud. Speech is turned into text by the browser's own speech
 * recognition (Chrome, Edge and Safari; typing works everywhere), and read aloud by its own voice.
 */

type Turn = { role: "user" | "assistant"; text: string };
type AnswerLink = { label: string; href: string };
type Entry = Turn & { links?: AnswerLink[]; error?: boolean };
type Status = "idle" | "listening" | "hearing" | "thinking";

/** The parts of the Web Speech API used here (Chrome and Safari still name it webkitSpeechRecognition). */
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onspeechstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const MIC_ERRORS: Record<string, string> = {
  "not-allowed": "The microphone is blocked for this site. Allow it in the browser's site settings, or type instead.",
  "service-not-allowed": "Speech recognition isn't allowed here. Type your question instead.",
  "audio-capture": "No microphone was found. Type your question instead.",
  network: "Speech recognition needs a connection. Type your question instead.",
};

export function VoiceAssistant() {
  const enabled = useVoiceSetting("enabled");
  const speak = useVoiceSetting("speak");
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Status>("idle");
  const [heard, setHeard] = useState("");
  const [typed, setTyped] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const recognition = useRef<Recognition | null>(null);
  const finalText = useRef("");
  const listRef = useRef<HTMLDivElement>(null);
  const canListen = recognitionCtor() !== null;

  const stopSpeaking = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  const say = useCallback(
    (text: string) => {
      if (!speak || !("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = navigator.language || "en-US";
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      setSpeaking(true);
      window.speechSynthesis.speak(u);
    },
    [speak],
  );

  const send = useCallback(
    async (question: string) => {
      const text = question.trim();
      if (!text) return;
      // Earlier turns (without failed ones) let follow-ups like "and yesterday?" make sense.
      const history: Turn[] = entries.filter((e) => !e.error).map(({ role, text }) => ({ role, text }));
      const turns = [...history, { role: "user" as const, text }].slice(-8);
      setEntries((list) => [...list, { role: "user", text }]);
      setStatus("thinking");
      setNotice(null);
      try {
        const res = await fetch("/api/ask", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ turns, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        });
        const body = (await res.json().catch(() => ({}))) as { text?: string; links?: AnswerLink[]; error?: string };
        if (!res.ok || !body.text) throw new Error(body.error ?? "The assistant couldn't answer just now.");
        setEntries((list) => [...list, { role: "assistant", text: body.text!, links: body.links }]);
        say(body.text);
      } catch (e) {
        const message = e instanceof Error ? e.message : "The assistant couldn't answer just now.";
        setEntries((list) => [...list, { role: "assistant", text: message, error: true }]);
      } finally {
        setStatus("idle");
      }
    },
    [entries, say],
  );

  const listen = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor || status === "thinking") return;
    if (status === "listening" || status === "hearing") {
      // Tapping again ends it now; onend sends what was heard.
      recognition.current?.stop();
      return;
    }
    stopSpeaking();
    const r = new Ctor();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.continuous = false;
    finalText.current = "";
    let failed = false;
    setHeard("");
    setNotice(null);
    r.onspeechstart = () => setStatus((s) => (s === "listening" ? "hearing" : s));
    r.onresult = (e) => {
      let interim = "";
      let done = "";
      for (let i = 0; i < e.results.length; i++) {
        const piece = e.results[i][0]?.transcript ?? "";
        if (e.results[i].isFinal) done += piece;
        else interim += piece;
      }
      // Everything heard so far: Safari, and Chrome when stopped by a tap, may never mark the last words final.
      finalText.current = `${done}${interim}`;
      setHeard(`${done}${interim}`);
    };
    r.onerror = (e) => {
      if (e.error === "aborted") return;
      failed = true;
      setNotice(
        e.error === "no-speech"
          ? "I didn't hear anything. Check that this site may use the microphone, then tap the mic and speak."
          : (MIC_ERRORS[e.error] ?? "The microphone stopped. Try again, or type instead."),
      );
    };
    r.onend = () => {
      recognition.current = null;
      setStatus((s) => (s === "listening" || s === "hearing" ? "idle" : s));
      setHeard("");
      const q = finalText.current.trim();
      if (q) void send(q);
      else if (!failed) setNotice("I didn't catch any words. Tap the mic, ask, then pause: it sends when you stop talking. Or type below.");
    };
    recognition.current = r;
    setStatus("listening");
    try {
      r.start();
    } catch {
      setStatus("idle");
      setNotice("The microphone couldn't start. Try again, or type instead.");
    }
  }, [send, status, stopSpeaking]);

  // Keep the newest answer in view.
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [entries, heard]);

  // Leaving the page, closing the panel or turning the assistant off stops the mic and the voice.
  useEffect(() => {
    if (open && enabled) return;
    recognition.current?.abort();
    // Cancelling ends the spoken line, whose onend clears "speaking".
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, [open, enabled]);
  useEffect(() => () => recognition.current?.abort(), []);

  if (!enabled || isDemoPath(path)) return null;

  const openAndListen = () => {
    setOpen(true);
    if (canListen) listen();
  };

  return (
    <div className="print:hidden">
      {open && (
        <section
          role="dialog"
          aria-label="Ask about your checks"
          className="panel fixed inset-x-2 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex max-h-[min(70vh,34rem)] flex-col gap-3 p-4 shadow-2xl sm:inset-x-auto sm:right-4 sm:w-[24rem]"
        >
          <header className="flex items-center gap-2">
            <h2 className="mr-auto font-semibold">Ask about your checks</h2>
            {speaking && (
              <button type="button" onClick={stopSpeaking} className="border border-hairline px-2 py-1 text-xs">
                Stop reading
              </button>
            )}
            <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="px-2 py-1 text-lg leading-none text-zinc-400">
              ×
            </button>
          </header>

          <div ref={listRef} aria-live="polite" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto text-sm">
            {entries.length === 0 && !heard && (
              <p className="text-zinc-400">
                {canListen ? "Tap the mic and ask, for example:" : "Type a question, for example:"} &ldquo;How did the line run last night?&rdquo; or
                &ldquo;Which pallets need review?&rdquo;
              </p>
            )}
            {entries.map((e, i) => (
              <div key={i} className={e.role === "user" ? "self-end bg-white/10 px-3 py-2" : "self-start px-1 py-1"}>
                <p className={e.error ? "text-amber-400" : e.role === "user" ? "text-zinc-200" : "text-foreground"}>{e.text}</p>
                {e.links && e.links.length > 0 && (
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                    {e.links.map((l) => (
                      <Link key={l.href} href={l.href} className="text-sky-300 underline underline-offset-2">
                        {l.label}
                      </Link>
                    ))}
                  </p>
                )}
              </div>
            ))}
            {heard && <p className="self-end px-3 py-2 text-zinc-400 italic">{heard}…</p>}
            {!heard && (status === "listening" || status === "hearing") && (
              <p className="text-sky-300">{status === "hearing" ? "Hearing you…" : "Listening: ask your question, then pause."}</p>
            )}
            {status === "thinking" && <p className="text-zinc-400">Looking it up…</p>}
          </div>

          {notice && <p className="text-xs text-amber-400">{notice}</p>}

          <form
            className="flex gap-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              const q = typed;
              setTyped("");
              // Safari reads aloud only after a tap has started speech once: an empty line here, inside the tap.
              if (speak && "speechSynthesis" in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance(""));
              void send(q);
            }}
          >
            <input
              value={typed}
              onChange={(ev) => setTyped(ev.target.value)}
              maxLength={500}
              placeholder="Or type a question"
              aria-label="Question"
              disabled={status === "thinking"}
              className="min-w-0 flex-1 border border-zinc-700 bg-zinc-900 px-2 py-2 text-sm"
            />
            <button type="submit" disabled={status === "thinking" || !typed.trim()} className="bg-foreground px-3 text-sm font-medium text-background disabled:opacity-50">
              Ask
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        onClick={open ? (canListen ? listen : () => setOpen(false)) : openAndListen}
        aria-label={status === "listening" || status === "hearing" ? "Stop listening" : open && canListen ? "Ask by voice" : "Ask about your checks"}
        aria-pressed={status === "listening" || status === "hearing"}
        disabled={status === "thinking"}
        className={`fixed right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 flex size-14 items-center justify-center rounded-full shadow-xl transition-colors disabled:opacity-60 ${
          status === "listening" || status === "hearing" ? "animate-pulse bg-red-500 text-white" : "bg-sky-500 text-white hover:bg-sky-400"
        }`}
      >
        <MicIcon />
      </button>
    </div>
  );
}

function MicIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
