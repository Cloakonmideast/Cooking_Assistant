import { useEffect, useRef, useState, type FormEvent } from "react";
import { Mic, MicOff } from "lucide-react";
import type { ProfileSetup } from "../api/types";
import { useKitchen, useKitchenActions, useKitchenFocus, useVoice } from "../kitchen";
import { ProfileFields } from "./ProfileFields";
import { Banner, Button, Field, Input } from "./ui";
import styles from "./GuidedProfileSetup.module.css";

export function useGuidedProfile() {
  useKitchenFocus("setup");
  return useKitchen((state) => state.setup);
}

interface GuidedProfileSetupProps {
  setup: ProfileSetup | null;
  consent: boolean;
  voiceAvailable: boolean;
  disabled?: boolean;
  updating?: boolean;
  onSaved(profile: ProfileSetup["pending_profile"]): void;
}

export function GuidedProfileSetup({ setup, consent, voiceAvailable, disabled, updating, onSaved }: GuidedProfileSetupProps) {
  const actions = useKitchenActions();
  const ready = useKitchen((state) => state.status === "open");
  const partial = useKitchen((state) => state.partial);
  const serverError = useKitchen((state) => state.lastError);
  const voice = useVoice();
  const { stopListening } = voice;
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedEvent = useRef<ProfileSetup | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const active = setup && !setup.done ? setup : null;

  useEffect(() => {
    if (setup?.done && savedEvent.current !== setup) {
      savedEvent.current = setup;
      if (!setup.pending_profile.voice_consent) stopListening();
      onSaved(setup.pending_profile);
    }
  }, [setup, stopListening, onSaved]);

  async function start(talking: boolean) {
    setError(null);
    actions.clearError();
    if (talking) void voice.unlock();
    setBusy(true);
    const response = await actions.action("profile_setup_start", { voice_consent: consent });
    setBusy(false);
    if (response.ok) {
      if (talking) void voice.startListening();
      else input.current?.focus();
    } else {
      setError(response.error ?? "Couldn't start the profile guide. Try again.");
    }
  }

  async function cancel() {
    stopListening();
    setBusy(true);
    const result = await actions.action("profile_setup_cancel");
    setBusy(false);
    if (!result.ok) setError(result.error ?? "Couldn't close setup. Try again.");
  }

  function send(text: string) {
    actions.clearError();
    setError(null);
    actions.say(text);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!answer.trim() || !ready) return;
    send(answer);
    setAnswer("");
  }

  if (!active) {
    return (
      <div className={styles.guide}>
        {error && <Banner tone="danger">{error}</Banner>}
        <div className={styles.controls}>
          {voiceAvailable && consent && (
            <Button disabled={disabled || !ready || busy} onClick={() => void start(true)}>
              {updating ? "Update by talking" : "Set up by talking"}
            </Button>
          )}
          <Button disabled={disabled || !ready || busy} variant="ghost" onClick={() => void start(false)}>
            {updating ? "Update with typed answers" : "Set up with typed answers"}
          </Button>
        </div>
      </div>
    );
  }

  const canTalk = voiceAvailable && active.pending_profile.voice_consent;
  const reviewing = active.field === null;
  return (
    <div className={styles.guide}>
      <div className={styles.prompt}>
        <p role="status" aria-live="polite">{active.reply ?? active.question}</p>
        {partial && <p className={styles.partial}>Hearing: {partial}</p>}
        {voice.listening && <p className={styles.partial}>Answer when Chef finishes speaking. Say “Hey Chef” if you need more time.</p>}
        {(error ?? serverError?.message) && <Banner tone="danger">{error ?? serverError?.message}</Banner>}
        {voice.error && <Banner tone="warning">{voice.error}</Banner>}
        {!ready && <Banner tone="warning">Reconnecting. Your answers are saved as a draft.</Banner>}
        <form className={styles.answer} onSubmit={submit}>
          <Input ref={input} aria-label="Type your answer" value={answer} onChange={(event) => setAnswer(event.target.value)}
            placeholder={reviewing ? "Type yes to save" : "Type your answer"} autoComplete="off" enterKeyHint="send" />
          <Button type="submit" disabled={!answer.trim() || !ready}>Send</Button>
        </form>
        <div className={styles.controls}>
          {canTalk && voice.supported && (
            <Button disabled={!ready || voice.mic === "starting"} aria-pressed={voice.listening}
              icon={voice.listening ? <MicOff size={20} aria-hidden="true" /> : <Mic size={20} aria-hidden="true" />}
              onClick={() => {
                if (voice.listening) {
                  stopListening();
                  input.current?.focus();
                } else {
                  void voice.startListening();
                }
              }}>
              {voice.listening ? "Type instead" : "Turn microphone on"}
            </Button>
          )}
          {voice.audioBlocked && <Button onClick={() => void voice.unlock()}>Tap to hear</Button>}
          <Button variant="ghost" disabled={!ready} onClick={() => send("repeat")}>Repeat question</Button>
          <Button variant="ghost" disabled={!ready} onClick={() => send("go back")}>Go back</Button>
          {reviewing ? (
            <Button disabled={!ready} variant="primary" onClick={() => send("yes")}>Yes, save my profile</Button>
          ) : (
            <Button disabled={!ready} variant="ghost" onClick={() => send("skip")}>Skip</Button>
          )}
          <Button disabled={!ready || busy} variant="ghost" onClick={() => void cancel()}>Use profile form</Button>
        </div>
      </div>
      <div className={setup?.field === "display_name" ? styles.active : undefined}>
        <Field label="Display name"><Input readOnly value={active.pending_profile.display_name} /></Field>
      </div>
      <ProfileFields value={active.pending_profile} onChange={() => {}} disabled activeField={active.field} />
    </div>
  );
}
