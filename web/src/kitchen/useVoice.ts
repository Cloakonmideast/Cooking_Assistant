import { useCallback } from "react";
import { micSupport } from "./mic";
import type { MicState } from "./model";
import { unlockAudio } from "./player";
import { getKitchen } from "./store";
import { useKitchen } from "./useKitchen";
import { getVoice } from "./voice";

export interface VoiceApi {
  /** The microphone is open and streaming to the kitchen. */
  listening: boolean;
  mic: MicState;
  /** Plain-language reason voice isn't working, or null. Typing and tapping always work. */
  error: string | null;
  /** False when this browser/page can never use the mic (insecure context, no API). */
  supported: boolean;
  /** The assistant's voice is off on this device. */
  muted: boolean;
  /** The assistant's voice is audible right now. */
  playing: boolean;
  /** Audio is waiting for a tap: show a "Tap to hear" control and call `unlock`. */
  audioBlocked: boolean;
  /** Call from a click/tap handler. Resolves true when listening. */
  startListening(): Promise<boolean>;
  stopListening(): void;
  toggleListening(): Promise<boolean>;
  toggleMute(): void;
  setMuted(muted: boolean): void;
  /** Stop the assistant's voice now (also what speaking over it does). */
  interrupt(): void;
  unlock(): Promise<boolean>;
  clearError(): void;
}

export function useVoice(): VoiceApi {
  const mic = useKitchen((s) => s.mic);
  const error = useKitchen((s) => s.voiceError);
  const muted = useKitchen((s) => s.muted);
  const playing = useKitchen((s) => s.playing);
  const audioBlocked = useKitchen((s) => s.audioBlocked);

  const startListening = useCallback(() => getVoice().start(), []);
  const stopListening = useCallback(() => getVoice().stop(null), []);
  const toggleListening = useCallback(
    () => (getKitchen().getState().mic === "off" ? getVoice().start() : (getVoice().stop(null), Promise.resolve(false))),
    [],
  );
  const setMuted = useCallback((m: boolean) => getKitchen().actions.setMuted(m), []);
  const toggleMute = useCallback(() => {
    const k = getKitchen();
    k.actions.setMuted(!k.getState().muted);
  }, []);
  const interrupt = useCallback(() => getKitchen().actions.interrupt(), []);
  const unlock = useCallback(async () => {
    const ok = await unlockAudio();
    if (ok) getKitchen().setState({ audioBlocked: false });
    return ok;
  }, []);
  const clearError = useCallback(() => getKitchen().actions.clearVoiceError(), []);

  return {
    listening: mic === "on",
    mic,
    error,
    supported: micSupport() === null,
    muted,
    playing,
    audioBlocked,
    startListening,
    stopListening,
    toggleListening,
    toggleMute,
    setMuted,
    interrupt,
    unlock,
    clearError,
  };
}
