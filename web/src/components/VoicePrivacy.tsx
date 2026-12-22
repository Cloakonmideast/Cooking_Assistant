import type { AppConfig, ProviderInfo } from "../api/types";
import { Banner, Chip, Toggle } from "./ui";
import styles from "./VoicePrivacy.module.css";

const NAMES: Record<string, string> = {
  gemini: "Google Gemini",
  cloudflare: "Cloudflare Workers AI",
  deepgram: "Deepgram",
  pyttsx3: "System voice (pyttsx3)",
  scripted: "Scripted demo",
};
const providerName = (p: ProviderInfo) => NAMES[p.name] ?? p.name;

function RunsChip({ p }: { p: ProviderInfo }) {
  if (!p.available) return <Chip tone="chilli">Not available</Chip>;
  if (p.runs === "cloud") return <Chip tone="turmeric">Online service</Chip>;
  if (p.runs === "local") return <Chip tone="cardamom">On this computer</Chip>;
  return <Chip>Scripted demo</Chip>;
}

function ProviderRow({ label, p }: { label: string; p: ProviderInfo }) {
  return (
    <div className={styles.row}>
      <dt>{label}</dt>
      <dd>
        <span className={styles.who}>
          <strong>{providerName(p)}</strong>
          <RunsChip p={p} />
        </span>
        <span className={styles.what}>
          {p.runs === "cloud" ? "Leaves this computer. " : p.runs === "local" ? "Stays on this computer. " : ""}
          Receives: {p.sends ? p.sends : "nothing"}.
        </span>
      </dd>
    </div>
  );
}

export interface VoicePrivacyProps {
  config: AppConfig;
  consent: boolean;
  onConsent: (v: boolean) => void;
  disabled?: boolean;
}

/** Plain-language account of who receives what, plus the voice consent toggle. */
export function VoicePrivacy({ config, consent, onConsent, disabled }: VoicePrivacyProps) {
  const { stt } = config;
  const scripted = config.mode === "scripted";
  const consentHint = scripted
    ? "Demo mode: scripted voices, no real speech recognition."
    : stt.runs === "cloud"
      ? `I agree my microphone audio goes to ${providerName(stt)} while the mic is on.`
      : stt.runs === "local"
        ? "Speech is handled on this computer."
        : "Speech is handled by the demo, not a real service.";
  return (
    <div className={styles.root}>
      {scripted && (
        <Banner tone="info" title="Demo mode: scripted voices, no real speech recognition.">
          Nothing you say is understood in this mode. Typing and tapping work the same as in the real thing.
        </Banner>
      )}
      <dl className={styles.list}>
        <ProviderRow label="Listening to you" p={config.stt} />
        <ProviderRow label="Speaking to you" p={config.tts} />
        <ProviderRow label="Writing recipes and answering questions" p={config.llm} />
      </dl>
      <ul className={styles.facts}>
        <li>The microphone is optional. You can type or tap everything you can say.</li>
        <li>Your browser asks for microphone permission only when you first tap the mic.</li>
        <li>You can change this any time in Profile.</li>
      </ul>
      <Toggle checked={consent} onChange={onConsent} label="Use voice" hint={consentHint} disabled={disabled} />
    </div>
  );
}
