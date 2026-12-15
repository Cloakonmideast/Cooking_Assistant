import type { AudioFrame } from "./socket";

interface Chunk {
  turn: number;
  seq: number;
  start: number;
  end: number;
  source: AudioBufferSourceNode;
}

export type EnqueueResult = "queued" | "dropped" | "blocked";

type AudioContextCtor = typeof AudioContext;
const LEAD_S = 0.06; // small cushion when starting from silence so the first chunk doesn't underrun

/** Gapless PCM16 playback on one AudioContext, with a notion of which segment is audible. */
export class PcmPlayer {
  private ctx: AudioContext | null = null;
  private chunks: Chunk[] = [];
  private nextStart = 0;
  private stoppedTurn = -1;
  private maxTurn = -1;
  private readonly listeners = new Set<() => void>();
  private blockedHandler: (() => void) | null = null;

  /** The (lazily created) shared context. Also used by the timer chime. */
  get context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === "undefined") return null;
    const Ctor: AudioContextCtor | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor({ latencyHint: "interactive" });
    return this.ctx;
  }

  get unlocked(): boolean {
    return this.ctx?.state === "running";
  }

  /** Call from a user gesture (tap, key press). Resolves true when audio can play. */
  async unlock(): Promise<boolean> {
    const ctx = this.context;
    if (!ctx) return false;
    try {
      if (ctx.state !== "running") await ctx.resume();
      // iOS Safari wants a sound actually started inside the gesture.
      const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start();
    } catch {
      /* still locked */
    }
    return ctx.state === "running";
  }

  /** Called when audio arrives but the browser still has the context locked. */
  onBlocked(handler: (() => void) | null): void {
    this.blockedHandler = handler;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    this.listeners.forEach((fn) => fn());
  }

  get isPlaying(): boolean {
    const ctx = this.ctx;
    return !!ctx && this.chunks.length > 0 && this.nextStart > ctx.currentTime;
  }

  /** The segment audible right now, or null (nothing playing, or only scheduled for later). */
  currentSeq(): number | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const now = ctx.currentTime;
    for (const c of this.chunks) {
      if (c.start <= now && now < c.end) return c.seq;
    }
    return null;
  }

  /** The turn audible right now (or null). */
  currentTurn(): number | null {
    const ctx = this.ctx;
    if (!ctx) return null;
    const now = ctx.currentTime;
    for (const c of this.chunks) {
      if (c.start <= now && now < c.end) return c.turn;
    }
    return null;
  }

  enqueue(frame: AudioFrame): EnqueueResult {
    if (frame.turn <= this.stoppedTurn) return "dropped";
    if (frame.sampleRate < 8000 || frame.sampleRate > 96000 || frame.pcm.length === 0) return "dropped";
    const ctx = this.context;
    if (!ctx) return "dropped";
    if (ctx.state !== "running") {
      void ctx.resume().catch(() => undefined);
      this.blockedHandler?.();
      return "blocked";
    }
    this.maxTurn = Math.max(this.maxTurn, frame.turn);

    const buffer = ctx.createBuffer(1, frame.pcm.length, frame.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frame.pcm.length; i++) data[i] = (frame.pcm[i] ?? 0) / 32768;

    const now = ctx.currentTime;
    const start = this.nextStart > now ? this.nextStart : now + LEAD_S;
    const end = start + buffer.duration;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    const chunk: Chunk = { turn: frame.turn, seq: frame.seq, start, end, source };
    source.onended = () => {
      source.disconnect();
      const i = this.chunks.indexOf(chunk);
      if (i >= 0) this.chunks.splice(i, 1);
      this.notify();
    };
    source.start(start);
    this.chunks.push(chunk);
    this.nextStart = end;
    this.notify();
    return "queued";
  }

  private halt(match: (c: Chunk) => boolean): void {
    const keep: Chunk[] = [];
    for (const c of this.chunks) {
      if (match(c)) {
        c.source.onended = null;
        try {
          c.source.stop();
        } catch {
          /* already ended */
        }
        c.source.disconnect();
      } else {
        keep.push(c);
      }
    }
    this.chunks = keep;
    const now = this.ctx?.currentTime ?? 0;
    this.nextStart = keep.reduce((m, c) => Math.max(m, c.end), now);
    this.notify();
  }

  /** Server said `playback_stop`: silence this turn and anything older, drop late chunks of them. */
  stopTurn(turn: number): void {
    this.stoppedTurn = Math.max(this.stoppedTurn, turn);
    this.halt((c) => c.turn <= turn);
  }

  /** Stop everything now (barge-in, mute, sign-out). Chunks of turns already seen are dropped on arrival. */
  stop(): void {
    this.stoppedTurn = Math.max(this.stoppedTurn, this.maxTurn);
    this.halt(() => true);
  }

  /** New connection: the server's turn numbering may have restarted. */
  resetStopped(): void {
    this.stoppedTurn = -1;
    this.maxTurn = -1;
  }
}

let shared: PcmPlayer | null = null;

export function getPlayer(): PcmPlayer {
  if (!shared) shared = new PcmPlayer();
  return shared;
}

let unlockInstalled = false;

/** Unlock the shared AudioContext. Call inside a click / key handler. */
export function unlockAudio(): Promise<boolean> {
  return getPlayer().unlock();
}

/** Unlock on the first user gesture anywhere on the page, so chimes and speech can play. */
export function installAutoUnlock(): void {
  if (unlockInstalled || typeof window === "undefined") return;
  unlockInstalled = true;
  const events = ["pointerdown", "keydown", "touchend"] as const;
  const handler = () => {
    void unlockAudio().then((ok) => {
      if (ok) events.forEach((e) => window.removeEventListener(e, handler, true));
    });
  };
  events.forEach((e) => window.addEventListener(e, handler, true));
}
