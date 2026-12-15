import type { CookState, Draft, ProfileSetup, Segment, Timer } from "../api/types";
import type { ConnectionStatus } from "./socket";

export interface TranscriptLine {
  /** Local, increasing; use as the React key. */
  id: number;
  role: "user" | "assistant";
  text: string;
  turn: number;
}

/** A timer that finished and still needs the cook's eyes ("Done" button). */
export interface FiredTimer {
  timer: Timer;
  /** It finished while this device was away: shown, but no chime. */
  missed: boolean;
  /** Local epoch ms when we noticed it. */
  noticedAt: number;
}

export interface PendingReading {
  kind: string;
  index: number;
  label: string;
}

export interface KitchenError {
  id: number;
  message: string;
  at: number;
}

export type TurnState = "idle" | "listening" | "thinking" | "speaking";
export type MicState = "off" | "starting" | "on";

export interface VoiceState {
  listening: boolean;
  provider: string;
  error: string | null;
}

export interface KitchenState {
  status: ConnectionStatus;
  /** The server rejected our session (4401). Send the user to sign in. */
  signedOut: boolean;
  /** A snapshot has arrived on the current connection. */
  ready: boolean;
  /** server_now - Date.now(), smoothed. Add to Date.now() to get server time. */
  serverOffsetMs: number;
  cook: CookState | null;
  draft: Draft | null;
  setup: ProfileSetup | null;
  timers: Timer[];
  /** The last ~50 spoken/typed lines, oldest first. */
  transcript: TranscriptLine[];
  /** Live speech-to-text of what the cook is saying right now ("" when none). */
  partial: string;
  /** The text most recently announced for speaking (all devices get it). */
  lastSegment: Segment | null;
  turnState: TurnState;
  voiceState: VoiceState | null;
  /** This device's microphone. */
  mic: MicState;
  /** Why voice isn't working, in plain words. Null when fine. */
  voiceError: string | null;
  /** An interrupted reading that "resume" can continue. */
  reading: PendingReading | null;
  lastError: KitchenError | null;
  firedQueue: FiredTimer[];
  /** This device doesn't play the assistant's voice (text still shows). */
  muted: boolean;
  /** Assistant audio is audible on this device right now. */
  playing: boolean;
  /** Audio arrived but the browser blocked playback until the user taps something. */
  audioBlocked: boolean;
}

export const TRANSCRIPT_MAX = 50;

export function initialState(muted: boolean): KitchenState {
  return {
    status: "offline",
    signedOut: false,
    ready: false,
    serverOffsetMs: 0,
    cook: null,
    draft: null,
    setup: null,
    timers: [],
    transcript: [],
    partial: "",
    lastSegment: null,
    turnState: "idle",
    voiceState: null,
    mic: "off",
    voiceError: null,
    reading: null,
    lastError: null,
    firedQueue: [],
    muted,
    playing: false,
    audioBlocked: false,
  };
}

// ---------------------------------------------------------------- pure helpers

/** Smooth the clock offset: first sample as is, then an EMA; a jump of > 5 s resets it. */
export function smoothOffset(prev: number | null, sample: number): number {
  if (prev === null || Math.abs(sample - prev) > 5000) return sample;
  return prev + 0.2 * (sample - prev);
}

/** Ignore an update that is older (lower rev) than what we already hold for the same cook. */
export function mergeCook(current: CookState | null, incoming: CookState | null): CookState | null {
  if (!incoming) return null;
  if (current && current.id === incoming.id) {
    if (incoming.rev < current.rev) return current;
    if (incoming.rev === current.rev && incoming.updated_at === current.updated_at) return current;
  }
  return incoming;
}

export function mergeDraft(current: Draft | null, incoming: Draft | null): Draft | null {
  if (!incoming) return null;
  if (current && current.id === incoming.id) {
    if (incoming.rev < current.rev) return current;
    if (incoming.rev === current.rev && incoming.updated_at === current.updated_at) return current;
  }
  return incoming;
}

export function pushTranscript(list: TranscriptLine[], line: TranscriptLine, max: number = TRANSCRIPT_MAX): TranscriptLine[] {
  const next = [...list, line];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Insert or replace a timer by id, keeping the list order stable. */
export function upsertTimer(timers: Timer[], timer: Timer): Timer[] {
  const i = timers.findIndex((t) => t.id === timer.id);
  if (i < 0) return [...timers, timer];
  const next = timers.slice();
  next[i] = timer;
  return next;
}

/**
 * Keep only the fired-queue entries whose timer is still fired and unacknowledged in `timers`
 * (another device may have tapped Done, or the timer was extended), refreshing the timer data.
 */
export function pruneFiredQueue(queue: FiredTimer[], timers: Timer[]): FiredTimer[] {
  const next: FiredTimer[] = [];
  for (const entry of queue) {
    const t = timers.find((x) => x.id === entry.timer.id);
    if (t && t.state === "fired" && !t.acknowledged) {
      next.push(t === entry.timer ? entry : { ...entry, timer: t });
    }
  }
  return next.length === queue.length && next.every((e, i) => e === queue[i]) ? queue : next;
}

/** A fired timer that finished this recently (server time) is "live" even if we saw it in a list. */
export const LIVE_WINDOW_MS = 10_000;

export function isLiveFire(timer: Timer, serverNow: number): boolean {
  if (timer.missed) return false;
  if (timer.fired_at === null) return false;
  return serverNow - timer.fired_at <= LIVE_WINDOW_MS;
}

// ---------------------------------------------------------------- announced timers

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The timer ids already announced on this device, kept in sessionStorage for the tab's session. */
export class AnnouncedSet {
  private ids = new Set<number>();

  constructor(
    private readonly storage: StorageLike | null,
    private readonly key = "cooking.announcedTimers",
  ) {
    try {
      const raw = storage?.getItem(key);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) for (const v of parsed) if (typeof v === "number") this.ids.add(v);
      }
    } catch {
      /* start empty */
    }
  }

  has(id: number): boolean {
    return this.ids.has(id);
  }

  add(id: number): void {
    if (this.ids.has(id)) return;
    this.ids.add(id);
    this.save();
  }

  delete(id: number): void {
    if (this.ids.delete(id)) this.save();
  }

  clear(): void {
    this.ids.clear();
    try {
      this.storage?.removeItem(this.key);
    } catch {
      /* ignore */
    }
  }

  private save(): void {
    try {
      const all = [...this.ids];
      this.storage?.setItem(this.key, JSON.stringify(all.slice(-200)));
    } catch {
      /* storage full or blocked: the in-memory set still dedupes */
    }
  }
}

export function sessionStorageOrNull(): StorageLike | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}
