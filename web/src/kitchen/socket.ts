import type { ClientMessage, ServerMessage } from "../api/types";
import { clientId } from "./ids";

export type ConnectionStatus = "connecting" | "open" | "reconnecting" | "offline";
export type Screen = Extract<ClientMessage, { type: "focus" }>["screen"];

export interface Focus {
  screen: Screen;
  cookId?: number | undefined;
  draftId?: number | undefined;
}

export interface AudioFrame {
  turn: number;
  seq: number;
  sampleRate: number;
  /** Mono PCM16 samples. */
  pcm: Int16Array;
}

export type SendOutcome = "sent" | "queued" | "dropped";

export interface SocketEvents {
  status: ConnectionStatus;
  /** Fired after hello was sent. `reconnected` is false for the very first connection. */
  open: { reconnected: boolean };
  message: ServerMessage;
  audio: AudioFrame;
  /** The server closed with 4401 (or /api/auth/me said 401): stop and sign in again. */
  unauthorized: undefined;
}

export type ServerMessageOf<T extends ServerMessage["type"]> = Extract<ServerMessage, { type: T }>;

export const CLOSE_UNAUTHORIZED = 4401;
export const HEARTBEAT_MS = 20_000;
const STALE_AFTER_MS = 50_000;
const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 8_000;
const QUEUE_MAX = 50;
const QUEUE_MAX_AGE_MS = 60_000;
const MAX_BUFFERED_BYTES = 1_000_000;

/** Reconnect delay: 0.5 s doubling to 8 s, with +-25% jitter. `random` is in [0, 1). */
export function backoffDelay(attempt: number, random: number = Math.random()): number {
  const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * Math.pow(2, Math.max(0, attempt)));
  return Math.round(base * (0.75 + random * 0.5));
}

/** Binary audio frame: u32 LE turn, u32 LE seq, u32 LE sample rate, then PCM16 LE mono. */
export function parseAudioFrame(buf: ArrayBuffer): AudioFrame | null {
  if (buf.byteLength < 12) return null;
  const view = new DataView(buf);
  const turn = view.getUint32(0, true);
  const seq = view.getUint32(4, true);
  const sampleRate = view.getUint32(8, true);
  const samples = Math.floor((buf.byteLength - 12) / 2);
  const pcm = new Int16Array(samples);
  for (let i = 0; i < samples; i++) pcm[i] = view.getInt16(12 + i * 2, true);
  return { turn, seq, sampleRate, pcm };
}

/** Messages that are meaningless once the connection has been gone for a while. */
export function isDroppableWhenOffline(msg: ClientMessage): boolean {
  switch (msg.type) {
    case "voice_start":
    case "voice_stop":
    case "interrupt":
    case "ping":
    case "mute": // the store re-sends the mute state on every open
    case "focus": // hello carries the current focus
    case "hello":
      return true;
    default:
      return false;
  }
}

type Handler<T> = (payload: T) => void;

interface QueuedMessage {
  msg: ClientMessage;
  at: number;
}

export class KitchenSocket {
  private ws: WebSocket | null = null;
  private status: ConnectionStatus = "offline";
  private readonly handlers: { [K in keyof SocketEvents]: Set<Handler<SocketEvents[K]>> } = {
    status: new Set(),
    open: new Set(),
    message: new Set(),
    audio: new Set(),
    unauthorized: new Set(),
  };
  private queue: QueuedMessage[] = [];
  private focus: Focus = { screen: "other" };
  private attempt = 0;
  private failures = 0; // connection attempts in a row that never opened
  private hasOpened = false;
  private wanted = false; // connect() called and close() not
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private lastRx = 0;
  private listening = false;

  constructor(private readonly url: string = defaultUrl()) {}

  get state(): ConnectionStatus {
    return this.status;
  }

  get isOpen(): boolean {
    return this.status === "open" && this.ws?.readyState === WebSocket.OPEN;
  }

  // ------------------------------------------------------------ events

  on<K extends keyof SocketEvents>(event: K, handler: Handler<SocketEvents[K]>): () => void {
    const set = this.handlers[event] as Set<Handler<SocketEvents[K]>>;
    set.add(handler);
    return () => set.delete(handler);
  }

  /** Subscribe to one kind of server message with its payload type narrowed. */
  onMessage<T extends ServerMessage["type"]>(type: T, handler: Handler<ServerMessageOf<T>>): () => void {
    return this.on("message", (msg) => {
      if (msg.type === type) handler(msg as ServerMessageOf<T>);
    });
  }

  private emit<K extends keyof SocketEvents>(event: K, payload: SocketEvents[K]): void {
    const set = this.handlers[event] as Set<Handler<SocketEvents[K]>>;
    for (const h of [...set]) {
      try {
        h(payload);
      } catch (e) {
        console.error("kitchen socket handler failed", e);
      }
    }
  }

  private setStatus(next: ConnectionStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.emit("status", next);
  }

  // ------------------------------------------------------------ lifecycle

  connect(): void {
    this.wanted = true;
    this.listen();
    if (this.ws || this.reconnectTimer) return;
    this.setStatus(this.hasOpened ? "reconnecting" : "connecting");
    this.openSocket();
  }

  /** Stop for good (until connect() is called again). Used on pagehide and sign-out. */
  close(): void {
    this.wanted = false;
    this.unlisten();
    this.clearReconnect();
    this.stopHeartbeat();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      detach(ws);
      try {
        ws.close(1000, "closing");
      } catch {
        /* ignore */
      }
    }
    this.setStatus("offline");
  }

  clearQueue(): void {
    this.queue = [];
  }

  private listen(): void {
    if (this.listening || typeof window === "undefined") return;
    this.listening = true;
    window.addEventListener("online", this.retryNow);
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  private unlisten(): void {
    if (!this.listening || typeof window === "undefined") return;
    this.listening = false;
    window.removeEventListener("online", this.retryNow);
    document.removeEventListener("visibilitychange", this.onVisibility);
  }

  private readonly onVisibility = (): void => {
    if (document.visibilityState === "visible") this.retryNow();
  };

  /** Skip the wait and try again now (network came back, tab became visible). */
  private readonly retryNow = (): void => {
    if (!this.wanted || this.ws) return;
    this.clearReconnect();
    this.attempt = 0;
    this.setStatus(this.hasOpened ? "reconnecting" : "connecting");
    this.openSocket();
  };

  private openSocket(): void {
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.attempt = 0;
      this.failures = 0;
      this.lastRx = Date.now();
      const reconnected = this.hasOpened;
      this.hasOpened = true;
      this.setStatus("open");
      this.rawSend(this.helloMessage());
      this.flushQueue();
      this.startHeartbeat();
      this.emit("open", { reconnected });
    };
    ws.onmessage = (ev: MessageEvent<unknown>) => {
      if (this.ws !== ws) return;
      this.lastRx = Date.now();
      this.onData(ev.data);
    };
    ws.onerror = () => {
      /* a close event always follows */
    };
    ws.onclose = (ev: CloseEvent) => {
      if (this.ws !== ws) return;
      this.onClosed(ev.code);
    };
  }

  private onClosed(code: number): void {
    const wasOpen = this.status === "open";
    this.ws = null;
    this.stopHeartbeat();
    if (code === CLOSE_UNAUTHORIZED) {
      this.giveUpUnauthorized();
      return;
    }
    if (!this.wanted) {
      this.setStatus("offline");
      return;
    }
    if (!wasOpen) this.failures++;
    this.scheduleReconnect();
    // A refused upgrade (401) shows up as a plain failed connect; ask the REST API what's wrong.
    if (!wasOpen && (this.failures === 2 || this.failures % 6 === 0)) void this.probeAuth();
  }

  private giveUpUnauthorized(): void {
    this.wanted = false;
    this.unlisten();
    this.clearReconnect();
    this.stopHeartbeat();
    this.queue = [];
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      detach(ws);
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    this.setStatus("offline");
    this.emit("unauthorized", undefined);
  }

  private async probeAuth(): Promise<void> {
    try {
      const res = await fetch("/api/auth/me", { credentials: "same-origin" });
      if (res.status === 401 && this.wanted) this.giveUpUnauthorized();
    } catch {
      /* network down: keep retrying */
    }
  }

  private scheduleReconnect(): void {
    if (!this.wanted) return;
    const offline = (typeof navigator !== "undefined" && navigator.onLine === false) || this.failures >= 3;
    this.setStatus(offline ? "offline" : "reconnecting");
    this.clearReconnect();
    const delay = backoffDelay(this.attempt++);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.wanted || this.ws) return;
      this.openSocket();
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  // ------------------------------------------------------------ heartbeat

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastRx > STALE_AFTER_MS) {
        // Nothing (not even a pong) for a long time: the link is dead. Don't wait for the OS.
        detach(ws);
        try {
          ws.close(4000, "stale");
        } catch {
          /* ignore */
        }
        this.onClosed(4000);
        return;
      }
      this.rawSend({ type: "ping" });
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat !== null) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    }
  }

  // ------------------------------------------------------------ receiving

  private onData(data: unknown): void {
    if (typeof data === "string") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      if (typeof parsed === "object" && parsed !== null && typeof (parsed as { type?: unknown }).type === "string") {
        this.emit("message", parsed as ServerMessage);
      }
      return;
    }
    if (data instanceof ArrayBuffer) {
      const frame = parseAudioFrame(data);
      if (frame) this.emit("audio", frame);
    }
  }

  // ------------------------------------------------------------ sending

  private helloMessage(): ClientMessage {
    return { type: "hello", client_id: clientId(), ...focusFields(this.focus) };
  }

  private rawSend(msg: ClientMessage): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  private flushQueue(): void {
    const now = Date.now();
    const pending = this.queue;
    this.queue = [];
    for (const { msg, at } of pending) {
      if (now - at > QUEUE_MAX_AGE_MS) continue;
      this.rawSend(msg);
    }
  }

  /**
   * Send now if open. Otherwise queue (say, action, ack_timers) or drop (voice, interrupt, ping,
   * mute, focus): those describe a moment that has passed by the time we reconnect.
   */
  send(msg: ClientMessage): SendOutcome {
    if (this.isOpen && this.rawSend(msg)) return "sent";
    if (isDroppableWhenOffline(msg)) return "dropped";
    this.queue.push({ msg, at: Date.now() });
    if (this.queue.length > QUEUE_MAX) this.queue.shift();
    return "queued";
  }

  /** Mic frames. Never queued: a late frame is worse than a missing one. */
  sendBinary(data: ArrayBuffer | Int16Array<ArrayBuffer>): boolean {
    const ws = this.ws;
    if (!this.isOpen || !ws || ws.bufferedAmount > MAX_BUFFERED_BYTES) return false;
    try {
      ws.send(data);
      return true;
    } catch {
      return false;
    }
  }

  /** Tell the server which screen this device is on. Re-sent automatically in every hello. */
  setFocus(focus: Focus): void {
    const same =
      this.focus.screen === focus.screen &&
      this.focus.cookId === focus.cookId &&
      this.focus.draftId === focus.draftId;
    this.focus = focus;
    if (same) return;
    if (this.isOpen) this.rawSend({ type: "focus", screen: focus.screen, ...focusIds(focus) });
  }

  get currentFocus(): Focus {
    return this.focus;
  }
}

function focusIds(f: Focus): { cook_id?: number; draft_id?: number } {
  return {
    ...(f.cookId !== undefined ? { cook_id: f.cookId } : {}),
    ...(f.draftId !== undefined ? { draft_id: f.draftId } : {}),
  };
}

function focusFields(f: Focus): { screen: Screen; cook_id?: number; draft_id?: number } {
  return { screen: f.screen, ...focusIds(f) };
}

function detach(ws: WebSocket): void {
  ws.onopen = null;
  ws.onmessage = null;
  ws.onerror = null;
  ws.onclose = null;
}

function defaultUrl(): string {
  const scheme = location.protocol === "https:" ? "wss" : "ws";
  return `${scheme}://${location.host}/api/ws`;
}
