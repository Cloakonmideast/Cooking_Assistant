import { MicCapture, describeMicError, micError } from "./mic";
import { unlockAudio } from "./player";
import { type KitchenStore, getKitchen } from "./store";
import { EnergyVad } from "./vad";

/**
 * The microphone session for this tab: capture -> socket, plus barge-in.
 * A singleton, so any number of components can read and drive the same session.
 */
export class VoiceController {
  private mic: MicCapture | null = null;
  private readonly vad = new EnergyVad();
  private streaming = false;
  private token = 0;

  constructor(private readonly kitchen: KitchenStore) {
    kitchen.socket.on("status", (status) => {
      // A reconnect means the server forgot our voice session; don't keep recording into the void.
      if (status !== "open" && this.kitchen.getState().mic !== "off") {
        this.stop("The connection dropped, so the microphone was turned off. Tap the mic to continue.");
      }
    });
    kitchen.socket.on("unauthorized", () => this.stop(null));
    kitchen.subscribe(() => {
      const s = this.kitchen.getState();
      if (s.mic === "on" && s.voiceState && !s.voiceState.listening && s.voiceState.error) {
        this.stop(s.voiceState.error);
      }
    });
    if (typeof window !== "undefined") window.addEventListener("pagehide", () => this.stop(null));
  }

  /** Unlock audio, open the mic, tell the server. Resolves true when listening. */
  async start(): Promise<boolean> {
    const k = this.kitchen;
    const s = k.getState();
    if (s.mic !== "off") return s.mic === "on";
    void unlockAudio(); // we're inside a user gesture
    k.ensureConnected();
    if (!k.socket.isOpen) {
      k.setState({ voiceError: "Not connected to the kitchen yet. Try again in a moment, or type instead." });
      return false;
    }
    const token = ++this.token;
    k.setState({ mic: "starting", voiceError: null });
    const mic = new MicCapture();
    this.mic = mic;
    this.streaming = false;
    this.vad.reset();
    try {
      await mic.start(
        (frame) => this.onFrame(frame),
        () => this.stop("The microphone was disconnected. Tap the mic to start again."),
      );
    } catch (e) {
      if (token === this.token) {
        mic.stop();
        this.mic = null;
        k.setState({ mic: "off", voiceError: describeMicError(e).message });
      }
      return false;
    }
    if (token !== this.token || !k.socket.isOpen) {
      // stopped, or the connection dropped, while the permission prompt was open
      mic.stop();
      if (token === this.token) {
        this.mic = null;
        k.setState({ mic: "off", voiceError: micError("failed").message });
      }
      return false;
    }
    k.socket.send({ type: "voice_start", sample_rate: 16000 });
    this.streaming = true;
    k.setState({ mic: "on" });
    return true;
  }

  /** Stop listening and release the microphone. `error` (if any) is shown as the voice error. */
  stop(error: string | null = null): void {
    const k = this.kitchen;
    const wasOn = this.mic !== null;
    this.token++;
    this.streaming = false;
    this.mic?.stop();
    this.mic = null;
    if (wasOn) k.socket.send({ type: "voice_stop" });
    const s = k.getState();
    if (s.mic !== "off" || error) k.setState({ mic: "off", ...(error ? { voiceError: error } : {}) });
  }

  private onFrame(frame: ArrayBuffer): void {
    if (!this.streaming) return;
    const k = this.kitchen;
    k.socket.sendBinary(frame);
    // Barge-in: speech over the assistant's voice stops it, here and at the server.
    const speechOverAudio = this.vad.push(new Int16Array(frame), k.player.isPlaying && !k.getState().muted);
    if (speechOverAudio) k.interrupt();
  }
}

let shared: VoiceController | null = null;

export function getVoice(): VoiceController {
  if (!shared) shared = new VoiceController(getKitchen());
  return shared;
}
