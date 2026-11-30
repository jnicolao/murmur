"use client";

// The installed build: models run in a local Python server.

import { useCallback, useEffect, useState } from "react";
import { Journal } from "@/components/Journal";
import { API, get, type Entry, type Timeline as TimelineData } from "@/lib/api";
import { useVoice } from "@/lib/useVoice";

export function ServerApp() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [timeline, setTimeline] = useState<TimelineData | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [rows, chart] = await Promise.all([get<Entry[]>("/entries"), get<TimelineData>("/timeline")]);
      setEntries(rows);
      setTimeline(chart);
    } catch {
      // The server is still waking up; the voice hook reports that.
    }
  }, []);

  const voice = useVoice(refresh);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const forget = async () => {
    const typed = window.prompt(
      'This deletes every entry and every recording on this machine. There is no undo.\n\nType "forget everything" to confirm.',
    );
    if (typed !== "forget everything") return;
    await fetch(`${API}/forget`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: typed }),
    });
    voice.clearTurns();
    void refresh();
  };

  return (
    <Journal
      voice={voice}
      entries={entries}
      timeline={timeline}
      onDelete={async (id) => {
        await fetch(`${API}/entries/${id}`, { method: "DELETE" });
        void refresh();
      }}
      onForget={forget}
      onMood={() => void refresh()}
      where="on this machine"
    />
  );
}
