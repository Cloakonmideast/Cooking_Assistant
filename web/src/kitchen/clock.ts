import { useSyncExternalStore } from "react";
import type { Timer } from "../api/types";

/**
 * Milliseconds left on a timer.
 * running: deadline (server epoch ms) minus the server's current time (now + offset).
 * paused: what the server said it had left. fired / cancelled: 0.
 */
export function remainingMs(
  timer: Pick<Timer, "state" | "deadline" | "remaining_s">,
  serverOffsetMs: number,
  now: number = Date.now(),
): number {
  switch (timer.state) {
    case "running":
      if (timer.deadline === null) return Math.max(0, timer.remaining_s * 1000);
      return Math.max(0, timer.deadline - (now + serverOffsetMs));
    case "paused":
      return Math.max(0, timer.remaining_s * 1000);
    default:
      return 0;
  }
}

/** Share of the timer still left, 0..1 (1 = full cup). */
export function remainingFraction(
  timer: Pick<Timer, "state" | "deadline" | "remaining_s" | "duration_s">,
  serverOffsetMs: number,
  now: number = Date.now(),
): number {
  if (timer.duration_s <= 0) return 0;
  const f = remainingMs(timer, serverOffsetMs, now) / (timer.duration_s * 1000);
  return Math.min(1, Math.max(0, f));
}

/** "m:ss", or "h:mm:ss" from an hour up. Rounds up so a countdown reads 0:01 until it is done. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

/** A spoken-style label for screen readers: "1 hour 5 minutes 3 seconds". */
export function clockLabel(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} ${h === 1 ? "hour" : "hours"}`);
  if (m > 0) parts.push(`${m} ${m === 1 ? "minute" : "minutes"}`);
  if (s > 0 || parts.length === 0) parts.push(`${s} ${s === 1 ? "second" : "seconds"}`);
  return parts.join(" ");
}

// ---------------------------------------------------------------- useNow
// One shared interval per period, so a dozen timer cups cost one setInterval.

interface Ticker {
  value: number;
  listeners: Set<() => void>;
  handle: ReturnType<typeof setInterval> | null;
}
const tickers = new Map<number, Ticker>();

function tickerFor(intervalMs: number): Ticker {
  let t = tickers.get(intervalMs);
  if (!t) {
    t = { value: Date.now(), listeners: new Set(), handle: null };
    tickers.set(intervalMs, t);
  }
  return t;
}

function subscribeTicker(intervalMs: number, listener: () => void): () => void {
  const t = tickerFor(intervalMs);
  t.listeners.add(listener);
  if (t.handle === null) {
    t.value = Date.now();
    t.handle = setInterval(() => {
      t.value = Date.now();
      t.listeners.forEach((fn) => fn());
    }, intervalMs);
  }
  return () => {
    t.listeners.delete(listener);
    if (t.listeners.size === 0 && t.handle !== null) {
      clearInterval(t.handle);
      t.handle = null;
    }
  };
}

/** Re-renders every `intervalMs` (default 1 s) with the current epoch ms. */
export function useNow(intervalMs: number = 1000): number {
  const ms = Math.max(50, Math.floor(intervalMs));
  return useSyncExternalStore(
    (listener) => subscribeTicker(ms, listener),
    () => tickerFor(ms).value,
    () => tickerFor(ms).value,
  );
}
