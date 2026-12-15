import type { ActionName, ClientMessage, ServerMessage, Timer } from "../api/types";
import { playTimerChime } from "./chime";
import { newActionId } from "./ids";
import {
  AnnouncedSet,
  type FiredTimer,
  type KitchenState,
  type PendingReading,
  initialState,
  isLiveFire,
  mergeCook,
  mergeDraft,
  pruneFiredQueue,
  pushTranscript,
  sessionStorageOrNull,
  smoothOffset,
  upsertTimer,
} from "./model";
import { type PcmPlayer, getPlayer, installAutoUnlock, unlockAudio } from "./player";
import { type Focus, KitchenSocket, type Screen } from "./socket";

export const ACTION_TIMEOUT_MS = 15_000;
const MUTED_KEY = "cooking.muted";

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** No action_result came back within 15 s. */
  timedOut?: boolean;
}

export interface ActionOptions {
  /** Sent as expected_rev: the server rejects the action if the cook moved on. */
  expectedRev?: number;
  /** Stop assistant speech on this device first (default true). */
  interrupt?: boolean;
}

export interface FocusIds {
  cookId?: number | undefined;
  draftId?: number | undefined;
}

export interface StoreDeps {
  socket?: KitchenSocket;
  player?: PcmPlayer;
  announced?: AnnouncedSet;
  /** Play the timer chime; defaults to the WebAudio synth on the shared context. */
  chime?: () => void;
}

interface PendingAction {
  resolve: (r: ActionResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface KitchenActions {
  say(text: string): string;
  action(name: ActionName, args?: Record<string, unknown>, opts?: ActionOptions): Promise<ActionResult>;
  focus(screen: Screen, ids?: FocusIds): void;
  ackTimers(ids: number[]): void;
  dismissFired(id: number): void;
  interrupt(): void;
  setMuted(muted: boolean): void;
  clearError(): void;
  clearVoiceError(): void;
  connect(): void;
  disconnect(): void;
  reset(): void;
}

export class KitchenStore {
  readonly socket: KitchenSocket;
  readonly player: PcmPlayer;
  /** Stable, pre-bound actions: safe to pass around or put in effect deps. */
  readonly actions: KitchenActions;

  private state: KitchenState;
  private readonly listeners = new Set<() => void>();
  private readonly pending = new Map<string, PendingAction>();
  private readonly announced: AnnouncedSet;
  private readonly dismissed = new Set<number>();
  private readonly chime: (timer: Timer) => void;
  private offset: number | null = null;
  private lineId = 0;
  private errorId = 0;
  private started = false;
  private pageHidden = false;

  constructor(deps: StoreDeps = {}) {
    this.socket = deps.socket ?? new KitchenSocket();
    this.player = deps.player ?? getPlayer();
    this.announced = deps.announced ?? new AnnouncedSet(sessionStorageOrNull());
    this.chime =
      deps.chime ??
      ((timer) => {
        const ctx = this.player.context;
        if (ctx && !this.state.muted) playTimerChime(ctx, `${timer.id}:${timer.fired_at}`);
      });
    this.state = initialState(readMuted());

    this.socket.on("status", (status) => this.setState({ status }));
    this.socket.on("open", () => {
      if (this.state.muted) this.socket.send({ type: "mute", muted: true });
    });
    this.socket.on("message", (msg) => this.handle(msg));
    this.socket.on("audio", (frame) => {
      if (this.state.muted) return;
      const result = this.player.enqueue(frame);
      if (result === "blocked" && !this.state.audioBlocked) this.setState({ audioBlocked: true });
    });
    this.socket.on("unauthorized", () => {
      this.player.stop();
      this.setState({ signedOut: true, status: "offline", ready: false });
    });
    this.player.onChange(() => {
      const playing = this.player.isPlaying;
      if (playing !== this.state.playing) this.setState({ playing, ...(playing ? { audioBlocked: false } : {}) });
    });
    this.player.onBlocked(() => {
      if (!this.state.audioBlocked) this.setState({ audioBlocked: true });
    });

    this.actions = {
      say: (t) => this.say(t),
      action: (n, a, o) => this.action(n, a, o),
      focus: (s, ids) => this.focus(s, ids),
      ackTimers: (ids) => this.ackTimers(ids),
      dismissFired: (id) => this.dismissFired(id),
      interrupt: () => this.interrupt(),
      setMuted: (m) => this.setMuted(m),
      clearError: () => this.setState({ lastError: null }),
      clearVoiceError: () => this.setState({ voiceError: null }),
      connect: () => this.connect(),
      disconnect: () => this.disconnect(),
      reset: () => this.reset(),
    };
  }

  // ------------------------------------------------------------ store plumbing

  getState = (): KitchenState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Merge a patch into the state and notify subscribers. Also used by the voice controller. */
  setState(patch: Partial<KitchenState>): void {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  // ------------------------------------------------------------ connection

  /** Connect on first use (idempotent). Does nothing once the server said we're signed out. */
  ensureConnected(): void {
    if (this.started || this.state.signedOut) return;
    this.connect();
  }

  connect(): void {
    if (!this.started) {
      this.started = true;
      installAutoUnlock();
      if (typeof window !== "undefined") {
        window.addEventListener("pagehide", this.onPageHide);
        window.addEventListener("pageshow", this.onPageShow);
      }
    }
    this.pageHidden = false;
    if (this.state.signedOut) this.setState({ signedOut: false });
    this.socket.connect();
  }

  disconnect(): void {
    this.socket.close();
  }

  /** Sign-out / user switch: drop the connection and everything we know about the old user. */
  reset(): void {
    this.socket.close();
    this.socket.clearQueue();
    this.player.stop();
    this.started = false;
    this.offset = null;
    this.announced.clear();
    this.dismissed.clear();
    this.failPending("Signed out.");
    this.state = initialState(this.state.muted);
    this.listeners.forEach((l) => l());
  }

  private readonly onPageHide = (): void => {
    this.pageHidden = true;
    this.socket.close();
  };

  private readonly onPageShow = (): void => {
    // Back/forward cache restore: the socket was closed on pagehide.
    if (this.pageHidden && this.started && !this.state.signedOut) {
      this.pageHidden = false;
      this.socket.connect();
    }
  };

  // ------------------------------------------------------------ server messages

  private handle(msg: ServerMessage): void {
    switch (msg.type) {
      case "snapshot": {
        this.player.resetStopped();
        this.noteServerNow(msg.server_now);
        const firedQueue = this.reconcileTimers(msg.timers, "snapshot", msg.server_now);
        this.setState({
          ready: true,
          cook: msg.cook,
          draft: msg.draft,
          timers: msg.timers,
          firedQueue,
          serverOffsetMs: this.offset ?? 0,
          partial: "",
        });
        return;
      }
      case "cook":
        this.setState({ cook: mergeCook(this.state.cook, msg.cook) });
        return;
      case "draft":
        this.setState({ draft: mergeDraft(this.state.draft, msg.draft) });
        return;
      case "setup":
        this.setState({ setup: msg.setup, partial: "" });
        return;
      case "timers": {
        this.noteServerNow(msg.server_now);
        const firedQueue = this.reconcileTimers(msg.timers, "timers", msg.server_now);
        this.setState({ timers: msg.timers, firedQueue, serverOffsetMs: this.offset ?? 0 });
        return;
      }
      case "timer_fired":
        this.onTimerFired(msg.timer, msg.server_now);
        return;
      case "transcript": {
        const line = { id: ++this.lineId, role: msg.role, text: msg.text, turn: msg.turn };
        this.setState({
          transcript: pushTranscript(this.state.transcript, line),
          ...(msg.role === "user" ? { partial: "" } : {}),
        });
        return;
      }
      case "partial":
        this.setState({ partial: msg.text });
        return;
      case "segment":
        this.setState({ lastSegment: msg.segment });
        return;
      case "playback_stop":
        this.player.stopTurn(msg.turn);
        return;
      case "turn_state":
        this.setState({ turnState: msg.state, ...(msg.state !== "listening" ? { partial: "" } : {}) });
        return;
      case "voice_state":
        this.setState({
          voiceState: { listening: msg.listening, provider: msg.provider, error: msg.error ?? null },
          ...(msg.error ? { voiceError: msg.error } : {}),
        });
        return;
      case "reading":
        this.setState({ reading: msg.pending as PendingReading | null });
        return;
      case "action_result":
        this.onActionResult(msg.action_id, msg.ok, msg.error);
        return;
      case "error":
        this.setError(msg.message);
        return;
      case "pong":
        return;
    }
  }

  private noteServerNow(serverNow: number): void {
    this.offset = smoothOffset(this.offset, serverNow - Date.now());
  }

  private setError(message: string): void {
    this.setState({ lastError: { id: ++this.errorId, message, at: Date.now() } });
  }

  // ------------------------------------------------------------ timers

  /**
   * Bring the fired queue in line with a full timer list: drop what was acknowledged elsewhere,
   * add what finished while we weren't looking (no chime unless it just happened).
   */
  private reconcileTimers(timers: Timer[], source: "snapshot" | "timers", serverNow: number): FiredTimer[] {
    let queue = pruneFiredQueue(this.state.firedQueue, timers);
    const chimes: Timer[] = [];
    const additions: FiredTimer[] = [];
    for (const t of timers) {
      if (t.state !== "fired") {
        // running / paused again (extended) or cancelled: a later fire is a new event
        this.announced.delete(t.id);
        this.dismissed.delete(t.id);
        continue;
      }
      if (t.acknowledged || this.dismissed.has(t.id)) continue;
      if (queue.some((e) => e.timer.id === t.id) || additions.some((e) => e.timer.id === t.id)) continue;
      const live = source === "timers" && !this.announced.has(t.id) && isLiveFire(t, serverNow);
      if (live) chimes.push(t);
      this.announced.add(t.id);
      additions.push({ timer: t, missed: !live, noticedAt: Date.now() });
    }
    if (additions.length > 0) queue = [...queue, ...additions];
    for (const timer of chimes) this.chime(timer);
    return queue;
  }

  private onTimerFired(timer: Timer, serverNow: number): void {
    this.noteServerNow(serverNow);
    const before = this.state.timers.find((t) => t.id === timer.id);
    const timers = upsertTimer(this.state.timers, timer);
    let firedQueue = this.state.firedQueue;
    const alreadyAnnounced = this.announced.has(timer.id) && before?.state === "fired";
    if (timer.acknowledged) {
      firedQueue = pruneFiredQueue(firedQueue, timers);
    } else if (!alreadyAnnounced && !this.dismissed.has(timer.id)) {
      this.announced.add(timer.id);
      this.chime(timer);
      firedQueue = [
        ...firedQueue.filter((e) => e.timer.id !== timer.id),
        { timer, missed: false, noticedAt: Date.now() },
      ];
    } else {
      firedQueue = pruneFiredQueue(firedQueue, timers);
    }
    this.setState({ timers, firedQueue, serverOffsetMs: this.offset ?? 0 });
  }

  /** Acknowledge fired timers (the "Done" button). Optimistic; queued if we're offline. */
  ackTimers(ids: number[]): void {
    if (ids.length === 0) return;
    for (const id of ids) this.dismissed.add(id);
    this.setState({
      firedQueue: this.state.firedQueue.filter((e) => !ids.includes(e.timer.id)),
      timers: this.state.timers.map((t) => (ids.includes(t.id) ? { ...t, acknowledged: true } : t)),
    });
    this.socket.send({ type: "ack_timers", ids });
  }

  dismissFired(id: number): void {
    this.ackTimers([id]);
  }

  // ------------------------------------------------------------ client actions

  /** Typed utterance, same path as voice. Returns its action id. */
  say(text: string): string {
    const clean = text.trim();
    const actionId = newActionId();
    if (!clean) return actionId;
    this.interruptIfPlaying();
    void unlockAudio();
    this.socket.send({ type: "say", text: clean, action_id: actionId });
    return actionId;
  }

  /** A tap on a control. Resolves with the server's action_result (never rejects). */
  action(name: ActionName, args?: Record<string, unknown>, opts: ActionOptions = {}): Promise<ActionResult> {
    if (opts.interrupt !== false) this.interruptIfPlaying();
    void unlockAudio();
    const actionId = newActionId();
    return new Promise<ActionResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(actionId);
        resolve({ ok: false, timedOut: true, error: "The kitchen didn't answer. Check your connection and try again." });
      }, ACTION_TIMEOUT_MS);
      this.pending.set(actionId, { resolve, timer });
      const msg: ClientMessage = {
        type: "action",
        name,
        action_id: actionId,
        ...(args ? { args } : {}),
        ...(opts.expectedRev !== undefined ? { expected_rev: opts.expectedRev } : {}),
      };
      this.socket.send(msg);
    });
  }

  private onActionResult(actionId: string, ok: boolean, error?: string): void {
    const p = this.pending.get(actionId);
    if (!p) {
      // a `say`, or an action that already timed out: surface a failure instead of losing it
      if (!ok) this.setError(error ?? "That didn't work. Try again.");
      return;
    }
    clearTimeout(p.timer);
    this.pending.delete(actionId);
    p.resolve({ ok, ...(error !== undefined ? { error } : {}) });
  }

  private failPending(error: string): void {
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error });
      this.pending.delete(id);
    }
  }

  focus(screen: Screen, ids: FocusIds = {}): void {
    const focus: Focus = { screen, cookId: ids.cookId, draftId: ids.draftId };
    if (screen !== "setup" && this.state.setup) this.setState({ setup: null, partial: "" });
    this.socket.setFocus(focus);
  }

  /** Stop the assistant's voice on this device and tell the server what was audible. */
  interrupt(): void {
    const heard = this.player.currentSeq();
    this.player.stop();
    this.socket.send({ type: "interrupt", heard_seq: heard });
  }

  private interruptIfPlaying(): void {
    if (this.player.isPlaying) this.interrupt();
  }

  setMuted(muted: boolean): void {
    if (muted === this.state.muted) return;
    try {
      localStorage.setItem(MUTED_KEY, muted ? "1" : "0");
    } catch {
      /* not persisted */
    }
    if (muted) this.player.stop();
    this.setState({ muted, ...(muted ? { audioBlocked: false } : {}) });
    this.socket.send({ type: "mute", muted });
  }
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === "1";
  } catch {
    return false;
  }
}

let shared: KitchenStore | null = null;

/** The one store for this tab, created on first use. */
export function getKitchen(): KitchenStore {
  if (!shared) shared = new KitchenStore();
  return shared;
}
