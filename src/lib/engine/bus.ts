// ─────────────────────────────────────────────────────────────
// Event bus: persists every run event and broadcasts to SSE.
// ─────────────────────────────────────────────────────────────

import { appendEvent, getEvents } from "../store";
import type { RunEvent } from "../types";

type Listener = (ev: RunEvent) => void;

const listeners = new Map<string, Set<Listener>>();

export async function emitEvent(
  runId: string,
  event: Omit<RunEvent, "id" | "runId" | "at"> &
    Partial<Pick<RunEvent, "at">>
): Promise<RunEvent> {
  const full = await appendEvent(runId, event);

  const set = listeners.get(runId);

  if (set) {
    for (const listener of [...set]) {
      try {
        listener(full);
      } catch {
        // Listener errors never break the engine.
      }
    }
  }

  return full;
}

export function subscribe(
  runId: string,
  listener: Listener
): () => void {
  if (!listeners.has(runId)) {
    listeners.set(runId, new Set());
  }

  listeners.get(runId)!.add(listener);

  return () => listeners.get(runId)?.delete(listener);
}

export function unsubscribeAll(runId: string) {
  listeners.delete(runId);
}

export { getEvents };