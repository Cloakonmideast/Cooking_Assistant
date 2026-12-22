import { useState, type FormEvent } from "react";
import { BookOpenText, Ear, Mic, MicOff, MessageSquareText, Send, Square, Volume2, VolumeX, X } from "lucide-react";
import { Button, IconButton, Input } from "../ui";
import { shallowEqual, useKitchen, useKitchenActions, useVoice } from "../../kitchen";
import styles from "./VoiceBar.module.css";

const TURN_LABEL = { idle: "", listening: "Listening", thinking: "Thinking", speaking: "Speaking" } as const;

/**
 * Always at the bottom: mic, what the app heard and said, stop/mute, and a typed box. Everything
 * the voice can do has a button or the box here.
 */
export function VoiceBar({ example, listeningHint, onResumeReading }: {
  example: string;
  listeningHint: string;
  onResumeReading?: () => void;
}) {
  const voice = useVoice();
  const actions = useKitchenActions();
  const { partial, lastSegment, turnState, reading, transcript } = useKitchen(
    (s) => ({ partial: s.partial, lastSegment: s.lastSegment, turnState: s.turnState, reading: s.reading, transcript: s.transcript }),
    shallowEqual,
  );
  const [text, setText] = useState("");
  const [showLog, setShowLog] = useState(false);

  const listening = voice.listening;
  const starting = voice.mic === "starting";
  const turn = TURN_LABEL[turnState];
  const line = partial ? partial : (lastSegment?.text ?? "");
  const hint = listening ? `Say “Hey Chef” to activate. ${listeningHint}` : "Turn on the mic to talk to Chef, or type below.";
  const error = voice.error ?? (voice.supported ? null : "Voice needs a secure page (https). You can still type or tap.");

  function submit(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    actions.say(t);
    setText("");
  }

  return (
    <div className={styles.bar}>
      {showLog && (
        <section className={styles.log} aria-label="Conversation">
          {transcript.length === 0 ? (
            <p className={styles.quiet}>Nothing said yet.</p>
          ) : (
            <ol className={styles.lines}>
              {transcript.slice(-12).map((l) => (
                <li key={l.id} className={styles.logLine} data-role={l.role}>
                  <span className={styles.who}>{l.role === "user" ? "You" : "Assistant"}</span>
                  <span>{l.text}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}

      {error && (
        <div className={styles.error} role="alert">
          <p>{error}</p>
          {voice.error && (
            <IconButton label="Dismiss microphone message" icon={<X size={20} strokeWidth={1.75} />} onClick={voice.clearError} />
          )}
        </div>
      )}

      <p className="sr-only" aria-live="polite">
        {lastSegment?.text}
      </p>

      <div className={styles.status}>
        <span className={styles.turn} data-state={turnState} aria-hidden="true" />
        <p className={styles.line} data-partial={partial ? "" : undefined}>
          {turn && <span className={styles.turnLabel}>{turn}. </span>}
          {line ? line : <span className={styles.quiet}>{hint}</span>}
        </p>
        <div className={styles.chips}>
          {voice.playing && (
            <Button icon={<Square size={18} strokeWidth={1.75} aria-hidden="true" />} onClick={voice.interrupt}>
              Stop speaking
            </Button>
          )}
          {voice.audioBlocked && (
            <Button variant="primary" icon={<Ear size={20} strokeWidth={1.75} aria-hidden="true" />} onClick={() => void voice.unlock()}>
              Tap to hear
            </Button>
          )}
          {reading && onResumeReading && (
            <Button
              icon={<BookOpenText size={20} strokeWidth={1.75} aria-hidden="true" />}
              onClick={onResumeReading}
              aria-label={`Carry on reading ${reading.label}`}
            >
              Carry on reading
            </Button>
          )}
        </div>
      </div>

      <form className={styles.controls} onSubmit={submit}>
        <IconButton
          label={listening ? "Turn microphone off" : starting ? "Starting microphone" : "Turn microphone on"}
          variant="secondary"
          size="md"
          pressed={listening}
          aria-busy={starting || undefined}
          icon={listening ? <Mic size={24} strokeWidth={1.75} /> : <MicOff size={24} strokeWidth={1.75} />}
          onClick={() => void voice.toggleListening()}
        />
        <Input
          className={styles.input}
          aria-label="Type to the assistant"
          placeholder={example}
          value={text}
          onChange={(e) => setText(e.target.value)}
          autoComplete="off"
          enterKeyHint="send"
        />
        <IconButton className={styles.send} label="Send" variant="secondary" icon={<Send size={22} strokeWidth={1.75} />} type="submit" disabled={!text.trim()} />
        <IconButton
          label={voice.muted ? "Turn assistant voice on" : "Mute assistant voice"}
          pressed={voice.muted}
          variant="secondary"
          icon={voice.muted ? <VolumeX size={22} strokeWidth={1.75} /> : <Volume2 size={22} strokeWidth={1.75} />}
          onClick={voice.toggleMute}
        />
        <IconButton
          label={showLog ? "Hide conversation" : "Show conversation"}
          pressed={showLog}
          variant="secondary"
          icon={<MessageSquareText size={22} strokeWidth={1.75} />}
          onClick={() => setShowLog((v) => !v)}
        />
      </form>
    </div>
  );
}
