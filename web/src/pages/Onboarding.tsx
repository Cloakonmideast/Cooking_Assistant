import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ApiError, completeOnboarding, getConfig, getProfile, putProfile } from "../api/client";
import type { Profile } from "../api/types";
import { useAsync } from "../api/useAsync";
import { useAuth } from "../auth";
import { GuidedProfileSetup, useGuidedProfile } from "../components/GuidedProfileSetup";
import { ProfileFields, type ProfileFieldsValue } from "../components/ProfileFields";
import { VoicePrivacy } from "../components/VoicePrivacy";
import { Banner, Button, SkeletonLines } from "../components/ui";
import styles from "./Onboarding.module.css";

export default function Onboarding() {
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  const next = from?.startsWith("/") && !from.startsWith("//") ? from : "/";
  const { refresh, user } = useAuth();
  const profileQ = useAsync(() => getProfile(), []);
  const configQ = useAsync((signal) => getConfig(signal), []);
  const setup = useGuidedProfile();
  const guiding = Boolean(setup && !setup.done);

  const [fields, setFields] = useState<ProfileFieldsValue | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const p = profileQ.data;
    if (p && !fields) {
      setFields({
        allergies: p.allergies,
        intolerances: p.intolerances,
        diets: p.diets,
        dislikes: p.dislikes,
        preferences: p.preferences,
        pantry: p.pantry,
        usual_servings: p.usual_servings,
      });
      setConsent(p.voice_consent);
    }
  }, [profileQ.data, fields]);

  async function finish() {
    if (!fields || !profileQ.data) return;
    setBusy(true);
    setError(null);
    try {
      const base: Profile = profileQ.data;
      const { onboarded: _ignored, ...rest } = base;
      void _ignored;
      await putProfile({ ...rest, ...fields, voice_consent: consent });
      await completeOnboarding(consent);
      await refresh();
      navigate(next, { replace: true });
    } catch (err) {
      setBusy(false);
      setError(err instanceof ApiError ? err.detail : "Something went wrong saving your setup. Try again.");
    }
  }

  const name = user?.display_name?.trim();

  return (
    <main className={styles.page}>
      <div className={styles.column}>
        <header className={styles.header}>
          <h1>{name ? `Welcome, ${name}. Let's set up your kitchen.` : "Let's set up your kitchen."}</h1>
          <p className={styles.lead}>
            Add the foods and dietary restrictions you want the cooking assistant to remember. You can update them later in Profile.
          </p>
          {!guiding && <a className={styles.guideLink} href="#ob-voice">Set up by talking or with guided questions</a>}
        </header>

        {!guiding && <section className={styles.section} aria-labelledby="ob-profile">
          <h2 id="ob-profile">Your profile</h2>
          <p className={styles.sectionLead}>
            Cooking Assistant checks every recipe against this and warns you. Skip anything that doesn't apply.
          </p>
          {profileQ.error ? (
            <Banner
              tone="danger"
              title="Couldn't load your profile."
              action={<Button onClick={profileQ.reload}>Try again</Button>}
            >
              {profileQ.error.detail}
            </Banner>
          ) : !fields ? (
            <div role="status" aria-label="Loading your profile">
              <SkeletonLines lines={6} />
            </div>
          ) : (
            <ProfileFields value={fields} onChange={setFields} disabled={busy} />
          )}
        </section>}

        <section className={styles.section} aria-labelledby="ob-voice">
          <h2 id="ob-voice" tabIndex={-1}>Voice and privacy</h2>
          {configQ.error ? (
            <Banner
              tone="warning"
              title="Couldn't load the voice settings."
              action={<Button onClick={configQ.reload}>Try again</Button>}
            >
              {configQ.error.detail} You can finish setup now and choose voice later in Profile.
            </Banner>
          ) : !configQ.data ? (
            <div role="status" aria-label="Loading voice settings">
              <SkeletonLines lines={4} />
            </div>
          ) : (
            <VoicePrivacy config={configQ.data} consent={guiding ? Boolean(setup?.pending_profile.voice_consent) : consent}
              onConsent={setConsent} disabled={busy || guiding} />
          )}
          <GuidedProfileSetup setup={setup} consent={consent} disabled={busy || !fields}
            voiceAvailable={Boolean(configQ.data?.stt.available)} onSaved={() => {
              void refresh().then((current) => {
                if (current?.onboarded) navigate(next, { replace: true });
              });
            }} />
        </section>

        {!guiding && <section className={styles.section} aria-labelledby="ob-finish">
          <h2 id="ob-finish">Start cooking</h2>
          <p className={styles.sectionLead}>Your choices are saved to your account only. No one else sees them.</p>
          {error && <Banner tone="danger">{error}</Banner>}
          <div>
            <Button variant="primary" size="lg" loading={busy} disabled={!fields} onClick={finish}>
              {busy ? "Saving" : "Finish setup"}
            </Button>
          </div>
        </section>}
      </div>
    </main>
  );
}
