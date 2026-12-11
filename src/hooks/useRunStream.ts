"use client";
// ── Live run stream: SSE events + run-state snapshots ──
import { useEffect, useRef, useState } from "react";
import type { RunEvent, RunState } from "@/lib/types";

export interface RunStream {
  events: RunEvent[];
  runState: RunState | null;
  connected: boolean;
  done: boolean;
}

export function useRunStream(runId: string | null, onTerminal?: () => void): RunStream {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [runState, setRunState] = useState<RunState | null>(null);
  const [connected, setConnected] = useState(false);
  const [done, setDone] = useState(false);
  const esRef = useRef<EventSource | null>(null);
  const terminalFired = useRef(false);

  useEffect(() => {
    // Never leak the previous run's timeline/state into a newly selected run.
    setEvents([]);
    setRunState(null);
    setConnected(false);
    setDone(false);
    terminalFired.current = false;
    if (!runId) return;
    const es = new EventSource(`/api/runs/${runId}/events`);
    esRef.current = es;

    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    es.onmessage = (msg) => {
      try {
        const ev = JSON.parse(msg.data) as RunEvent;
        setEvents((prev) => (prev.some((p) => p.id === ev.id) ? prev : [...prev, ev]));
      } catch {
        /* ignore malformed */
      }
    };
    es.addEventListener("run_state", (msg) => {
      try {
        const state = JSON.parse(msg.data) as RunState;
        setRunState(state);
        if (["completed", "failed", "cancelled"].includes(state.status) && !terminalFired.current) {
          terminalFired.current = true;
          setDone(true);
          onTerminal?.();
        }
      } catch {
        /* ignore */
      }
    });
    es.addEventListener("done", () => {
      setDone(true);
      // Server closed the stream after the terminal snapshot — stop
      // reconnecting (the run state is final).
      es.close();
    });

    return () => {
      es.close();
      esRef.current = null;
      setConnected(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  return { events, runState, connected, done };
}
