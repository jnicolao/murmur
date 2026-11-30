"use client";

// The live demo: every model runs in this tab. Nothing downloads until the
// visitor chooses to load it, and they are told what that costs first.

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Journal } from "@/components/Journal";
import type { Entry, Timeline as TimelineData } from "@/lib/api";
import shared from "@/lib/shared.json";
import { DOWNLOAD_TOTAL, type Stage } from "@/lib/engine/models";
import { useLocalVoice } from "@/lib/useLocalVoice";

const REPO = "https://github.com/jnicolao/murmur";
const GB = (bytes: number) => (bytes / 1e9).toFixed(1);
const STAGE_LABEL: Record<Stage, string> = {
  speech: "Speech recognition",
  voice: "Voice",
  language: "Language model",
};

declare global {
  interface Window {
    __murmur?: unknown;
  }
}

export function BrowserApp() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [timeline, setTimeline] = useState<TimelineData | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  // The voice hook reports a finished turn; the page then re-reads the journal.
  const refreshRef = useRef<() => void>(() => {});
  const local = useLocalVoice(useCallback(() => refreshRef.current(), []));

  const refresh = useCallback(() => {
    const store = local.store.current;
    if (!store) return;
    setEntries(store.entries());
    setTimeline(store.timeline(shared.trend));
  }, [local.store]);
  refreshRef.current = refresh;

  useEffect(() => {
    refresh();
  }, [refresh, local.phase]);

  // A private window or a nearly full disk can leave too little room for the
  // models. Better to say so than to fail at 80%.
  useEffect(() => {
    (async () => {
      try {
        const { quota = 0, usage = 0 } = await navigator.storage.estimate();
        if (quota - usage < DOWNLOAD_TOTAL * 1.1) {
          setStorageWarning(
            `This browser is allowing this page about ${GB(quota - usage)} GB of storage, less than the ${GB(DOWNLOAD_TOTAL)} GB Murmur needs. A private window often does this; a normal one usually has room.`,
          );
        }
      } catch {
        // No estimate available; try anyway.
      }
    })();
  }, []);

  // A hook for the end-to-end check, which feeds recorded audio in place of a
  // microphone. Only present when the page is opened with ?e2e.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("e2e")) {
      window.__murmur = { submit: local.submit, phase: local.phase, turns: local.turns, store: local.store.current };
    }
  }, [local.submit, local.phase, local.turns, local.store]);

  if (local.phase !== "loaded") {
    return (
      <main className="mx-auto w-full max-w-2xl px-5 pb-16 pt-10">
        <header className="mb-8 text-center">
          <h1 className="text-[28px] font-semibold tracking-[0.03em] text-[var(--color-indigo-deep)]">murmur</h1>
          <p className="text-sm text-[var(--color-muted)]">A space for your inner voice.</p>
        </header>

        <section className="rounded-xl border border-[var(--color-line)] bg-white px-6 py-5 text-[15px] leading-relaxed">
          {local.phase === "checking" && <p className="text-[var(--color-muted)]">Checking whether this browser can run Murmur.</p>}

          {local.phase === "unsupported" && (
            <>
              <p className="font-semibold">This browser cannot run Murmur.</p>
              <p className="mt-2 text-[var(--color-muted)]">{local.unsupportedReason}</p>
              <p className="mt-2 text-[var(--color-muted)]">
                Recent desktop Chrome or Edge can. Or read how it works on{" "}
                <a className="underline" href={REPO}>
                  GitHub
                </a>
                .
              </p>
            </>
          )}

          {(local.phase === "ready-to-load" || local.phase === "failed") && (
            <>
              <p className="font-semibold">Murmur runs entirely in your browser.</p>
              <p className="mt-3">
                Nothing you say is sent anywhere. There is no server behind this page: listening, the reply, and the
                voice all run on your own device.
              </p>
              <p className="mt-3">
                Loading it downloads about {GB(DOWNLOAD_TOTAL)} GB of models from Hugging Face, once. They stay in this
                browser, so later visits start in seconds.
              </p>
              <p className="mt-3 text-[var(--color-muted)]">
                Replies take several seconds here, slower than the installed version, because your computer is doing
                the work a server usually would.
              </p>
              {storageWarning && <p className="mt-3 text-[var(--color-blush)]">{storageWarning}</p>}
              {local.phase === "failed" && (
                <p className="mt-3 text-[var(--color-blush)]">Loading stopped: {local.status}</p>
              )}
              <button
                onClick={() => void local.load()}
                className="mt-5 rounded-lg bg-[var(--color-indigo-deep)] px-5 py-2.5 text-sm font-medium text-white"
              >
                {local.phase === "failed" ? "Try again" : `Load Murmur, ${GB(DOWNLOAD_TOTAL)} GB`}
              </button>
            </>
          )}

          {local.phase === "loading" && (
            <>
              <p className="font-semibold">Loading Murmur into your browser</p>
              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[var(--color-line)]">
                <div
                  className="h-full bg-[var(--color-indigo-deep)] transition-[width] duration-500"
                  style={{ width: `${Math.round((local.progress?.overall ?? 0) * 100)}%` }}
                />
              </div>
              <p className="mt-2 text-[13px] tabular-nums text-[var(--color-muted)]">
                {local.progress ? `${STAGE_LABEL[local.progress.stage]}, ` : ""}
                {Math.round((local.progress?.overall ?? 0) * 100)}% of {GB(DOWNLOAD_TOTAL)} GB
              </p>
            </>
          )}
        </section>

        <p className="mt-6 text-center text-[13px] text-[var(--color-muted)]">
          Murmur is a journal, not therapy. Curious how it handles someone in crisis?{" "}
          <Link className="underline" href="/safety">
            Run its safety check in your browser
          </Link>
          .
        </p>
      </main>
    );
  }

  const store = local.store.current;
  return (
    <Journal
      voice={local}
      entries={entries}
      timeline={timeline}
      onDelete={(id) => {
        store?.deleteEntry(id);
        refresh();
      }}
      onForget={() => {
        const typed = window.prompt(
          'This deletes every entry kept in this browser. There is no undo.\n\nType "forget everything" to confirm.',
        );
        if (typed !== "forget everything") return;
        store?.forgetEverything();
        local.clearTurns();
        refresh();
      }}
      onMood={refresh}
      where="in this browser"
      notice={
        store && !store.persistent ? (
          <p className="mb-6 rounded-lg bg-[var(--color-blush-soft)] px-4 py-2 text-center text-[13px]">
            This browser is not allowing storage, so entries last only until you close the tab.
          </p>
        ) : null
      }
      footerExtra={
        <Link className="text-[13px] underline" href="/safety">
          Safety check
        </Link>
      }
    />
  );
}
