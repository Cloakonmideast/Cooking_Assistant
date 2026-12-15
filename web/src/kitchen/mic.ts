import { PCM_WORKLET_URL } from "./workletUrl";

export type MicErrorCode = "insecure" | "unsupported" | "denied" | "no-device" | "busy" | "failed";

export class MicError extends Error {
  readonly code: MicErrorCode;
  constructor(code: MicErrorCode, message: string) {
    super(message);
    this.name = "MicError";
    this.code = code;
  }
}

const MESSAGES: Record<MicErrorCode, string> = {
  insecure: "Voice needs a secure connection. Open the app over https (localhost also works), or type or tap instead.",
  unsupported: "This browser can't use the microphone here. You can still type or tap.",
  denied: "Microphone permission was denied. You can still type or tap.",
  "no-device": "No microphone was found. Plug one in, or type or tap instead.",
  busy: "The microphone is busy in another app. Close it there and try again, or type or tap.",
  failed: "The microphone couldn't start. You can still type or tap.",
};

export function micError(code: MicErrorCode): MicError {
  return new MicError(code, MESSAGES[code]);
}

/** Map whatever getUserMedia / AudioWorklet threw to one of our plain-language errors. */
export function describeMicError(e: unknown): MicError {
  if (e instanceof MicError) return e;
  const name = typeof e === "object" && e !== null && "name" in e ? String((e as { name: unknown }).name) : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return micError("denied");
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return micError("no-device");
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return micError("busy");
    default:
      return micError("failed");
  }
}

/** Can this page ask for the microphone at all? Returns the reason code if not. */
export function micSupport(): MicErrorCode | null {
  if (typeof window === "undefined") return "unsupported";
  if (!window.isSecureContext) return "insecure"; // localhost counts as secure
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") return "unsupported";
  if (typeof AudioWorkletNode === "undefined") return "unsupported";
  return null;
}

type AudioContextCtor = typeof AudioContext;
function audioContextCtor(): AudioContextCtor | undefined {
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
}

export const FRAME_SAMPLES = 320; // 20 ms at 16 kHz
export const TARGET_RATE = 16000;

/**
 * Microphone -> 16 kHz mono Int16 frames of 20 ms (640 bytes each), via an AudioWorklet.
 * One instance = one capture session; make a new one for each start.
 */
export class MicCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private sink: GainNode | null = null;
  private stopped = false;

  get active(): boolean {
    return this.stream !== null && !this.stopped;
  }

  /** Throws MicError. `onFrame` gets a 640-byte ArrayBuffer; `onEnded` fires if the device goes away. */
  async start(onFrame: (frame: ArrayBuffer) => void, onEnded: () => void): Promise<void> {
    const unsupported = micSupport();
    if (unsupported) throw micError(unsupported);
    const Ctor = audioContextCtor();
    if (!Ctor) throw micError("unsupported");

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch (e) {
      throw describeMicError(e);
    }
    if (this.stopped) {
      this.releaseStream();
      return;
    }

    try {
      // Default sample rate: Firefox refuses a mic stream in a context with a different rate,
      // so the worklet downsamples instead of asking for a 16 kHz context.
      const ctx = new Ctor({ latencyHint: "interactive" });
      this.ctx = ctx;
      await ctx.audioWorklet.addModule(PCM_WORKLET_URL);
      if (this.stopped) {
        this.stop();
        return;
      }
      const node = new AudioWorkletNode(ctx, "pcm-capture", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
        processorOptions: { frameSamples: FRAME_SAMPLES, targetRate: TARGET_RATE },
      });
      node.port.onmessage = (ev: MessageEvent<unknown>) => {
        if (!this.stopped && ev.data instanceof ArrayBuffer) onFrame(ev.data);
      };
      const source = ctx.createMediaStreamSource(this.stream);
      const sink = ctx.createGain(); // silent sink keeps the worklet pulled by the graph
      sink.gain.value = 0;
      source.connect(node);
      node.connect(sink);
      sink.connect(ctx.destination);
      this.node = node;
      this.source = source;
      this.sink = sink;
      if (ctx.state === "suspended") await ctx.resume();
      for (const track of this.stream.getAudioTracks()) {
        track.onended = () => {
          if (!this.stopped) onEnded();
        };
      }
    } catch (e) {
      this.stop();
      throw describeMicError(e);
    }
  }

  private releaseStream(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.onended = null;
        track.stop();
      }
      this.stream = null;
    }
  }

  /** Release the mic (the browser's recording indicator goes off) and tear the graph down. */
  stop(): void {
    this.stopped = true;
    if (this.node) {
      this.node.port.onmessage = null;
      this.node.disconnect();
    }
    this.source?.disconnect();
    this.sink?.disconnect();
    this.node = null;
    this.source = null;
    this.sink = null;
    this.releaseStream();
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      void ctx.close().catch(() => undefined);
    }
  }
}
