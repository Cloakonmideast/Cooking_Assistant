import { useEffect, useMemo, useState } from "react";
import { LogOut } from "lucide-react";
import { ApiError, getCliImport, getConfig, getProfile, postCliImport, putProfile } from "../api/client";
import type { CliImportPreview, Profile as ProfileData } from "../api/types";
import { useAsync } from "../api/useAsync";
import { useAuth } from "../auth";
import { GuidedProfileSetup, useGuidedProfile } from "../components/GuidedProfileSetup";
import { ProfileFields, type ProfileFieldsValue } from "../components/ProfileFields";
import { VoicePrivacy } from "../components/VoicePrivacy";
import { Banner, Button, Checkbox, Chip, Field, Input, SkeletonLines, useToast } from "../components/ui";
import styles from "./Profile.module.css";

interface FormState extends ProfileFieldsValue {
  display_name: string;
  voice_consent: boolean;
}

const toForm = (p: ProfileData): FormState => ({
  allergies: p.allergies,
  intolerances: p.intolerances,
  diets: p.diets,
  dislikes: p.dislikes,
  preferences: p.preferences,
  pantry: p.pantry,
  usual_servings: p.usual_servings,
  display_name: p.display_name,
  voice_consent: p.voice_consent,
});

export default function Profile() {
  const { user, signOut, refresh } = useAuth();
  const toast = useToast();
  const profileQ = useAsync(() => getProfile(), []);
  const configQ = useAsync((signal) => getConfig(signal), []);
  const setup = useGuidedProfile();
  const guiding = Boolean(setup && !setup.done);

  const [form, setForm] = useState<FormState | null>(null);
  const [saved, setSaved] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (profileQ.data && !form) {
      const f = toForm(profileQ.data);
      setForm(f);
      setSaved(f);
    }
  }, [profileQ.data, form]);

  const dirty = useMemo(() => form && saved && JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);
  const foodDraftDirty = form && saved && JSON.stringify({ ...form, voice_consent: saved.voice_consent }) !== JSON.stringify(saved);

  async function save() {
    if (!form || !profileQ.data) return;
    setSaving(true);
    setSaveError(null);
    try {
      const next = await putProfile({ ...form, display_name: form.display_name.trim() });
      const f = toForm(next);
      setForm(f);
      setSaved(f);
      profileQ.setData(next);
      await refresh();
      toast.success("Profile saved.");
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.detail : "Couldn't save your profile. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function applyImportedPreferences() {
    // The CLI import can add preferences; pull them in unless there are unsaved edits.
    if (dirty) {
      toast.info("Imported preferences are saved. Save or discard your edits, then reload to see them.");
      return;
    }
    try {
      const p = await getProfile();
      const f = toForm(p);
      setForm(f);
      setSaved(f);
    } catch {
      /* the import result message already told them it worked */
    }
  }

  return (
    <div className={styles.page}>
      <h1>Profile</h1>

      <section className={styles.section} aria-labelledby="p-account">
        <h2 id="p-account">Account</h2>
        {!form ? (
          profileQ.error ? (
            <Banner tone="danger" title="Couldn't load your profile." action={<Button onClick={profileQ.reload}>Try again</Button>}>
              {profileQ.error.detail}
            </Banner>
          ) : (
            <div role="status" aria-label="Loading your profile">
              <SkeletonLines lines={3} />
            </div>
          )
        ) : (
          <div className={styles.account}>
            <Field label="Display name">
              <Input value={form.display_name} disabled={guiding} onChange={(e) => setForm({ ...form, display_name: e.target.value })} autoComplete="name" />
            </Field>
            <div className={styles.email}>
              <span className={styles.emailLabel}>Email</span>
              <span>{user?.email}</span>
            </div>
            <div>
              <Button
                icon={<LogOut size={20} strokeWidth={1.75} />}
                loading={signingOut}
                onClick={async () => {
                  setSigningOut(true);
                  await signOut();
                }}
              >
                Sign out
              </Button>
            </div>
          </div>
        )}
      </section>

      {form && (
        <form
          className={styles.formWrap}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {!guiding && <section className={styles.section} aria-labelledby="p-food">
            <h2 id="p-food">Your food profile</h2>
            <ProfileFields value={form} onChange={(v) => setForm({ ...form, ...v })} disabled={saving} />
          </section>}

          <section className={styles.section} aria-labelledby="p-voice">
            <h2 id="p-voice">Voice and privacy</h2>
            {configQ.data ? (
              <VoicePrivacy config={configQ.data} consent={guiding ? Boolean(setup?.pending_profile.voice_consent) : form.voice_consent}
                onConsent={(v) => setForm({ ...form, voice_consent: v })} disabled={saving || guiding} />
            ) : configQ.error ? (
              <Banner tone="warning" title="Couldn't load the voice settings." action={<Button onClick={configQ.reload}>Try again</Button>}>
                {configQ.error.detail}
              </Banner>
            ) : (
              <div role="status" aria-label="Loading voice settings">
                <SkeletonLines lines={3} />
              </div>
            )}
          </section>

          {!guiding && <div className={styles.saveBar}>
            {saveError && <Banner tone="danger">{saveError}</Banner>}
            <div className={styles.saveRow}>
              <Button type="submit" variant="primary" size="lg" loading={saving} disabled={!dirty}>
                {saving ? "Saving" : "Save changes"}
              </Button>
              <span className={styles.dirty} aria-live="polite">
                {dirty ? "You have unsaved changes." : ""}
              </span>
            </div>
          </div>}
        </form>
      )}

      <section className={styles.section} aria-label="Guided profile update">
        <GuidedProfileSetup setup={setup} consent={Boolean(form?.voice_consent)}
          disabled={!form || saving || Boolean(foodDraftDirty)} updating voiceAvailable={Boolean(configQ.data?.stt.available)}
          onSaved={(next) => {
            const profile = { ...next, onboarded: true };
            const updated = toForm(profile);
            setForm(updated);
            setSaved(updated);
            profileQ.setData(profile);
            void refresh();
            toast.success("Profile saved.");
          }} />
      </section>

      <CliImportSection
        available={configQ.data?.cli_import_available}
        configError={Boolean(configQ.error)}
        onPreferencesImported={applyImportedPreferences}
      />
    </div>
  );
}

function CliImportSection({
  available,
  configError,
  onPreferencesImported,
}: {
  available: boolean | undefined;
  configError: boolean;
  onPreferencesImported: () => void;
}) {
  const q = useAsync<CliImportPreview | null>(async () => (available ? await getCliImport() : null), [available]);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [prefs, setPrefs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const preview = q.data;
  const importable = useMemo(() => preview?.recipes.filter((r) => !r.already_imported) ?? [], [preview]);
  const nothingToDo = picked.size === 0 && !prefs;

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      const out = await postCliImport([...picked], prefs);
      const parts = [`Imported ${out.imported} ${out.imported === 1 ? "recipe" : "recipes"}`];
      if (out.skipped) parts.push(`skipped ${out.skipped} already in your book`);
      setResult({ ok: true, text: parts.join(", ") + (prefs ? ". Preferences were added to your profile." : ".") });
      setPicked(new Set());
      if (prefs) onPreferencesImported();
      setPrefs(false);
      q.reload();
    } catch (err) {
      setResult({ ok: false, text: err instanceof ApiError ? err.detail : "The import didn't finish. Try again." });
    } finally {
      setBusy(false);
    }
  }

  function toggle(id: number, on: boolean) {
    setPicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  let body;
  if (available === false || configError) {
    body = (
      <p className={styles.muted}>
        {configError
          ? "Couldn't check whether importing is available. Reload the page to try again."
          : "Importing from the command-line version isn't available here. It only works when the web app runs on the same computer as your command-line recipes."}
      </p>
    );
  } else if (available === undefined || q.loading) {
    body = (
      <div role="status" aria-label="Looking for command-line recipes">
        <SkeletonLines lines={3} />
      </div>
    );
  } else if (q.error) {
    body = (
      <Banner tone="danger" title="Couldn't look for command-line recipes." action={<Button onClick={q.reload}>Try again</Button>}>
        {q.error.detail}
      </Banner>
    );
  } else if (!preview || !preview.available) {
    body = (
      <p className={styles.muted}>
        {preview?.reason ? `Not available: ${preview.reason}` : "No command-line recipe data was found on this computer."}
      </p>
    );
  } else if (preview.recipes.length === 0 && preview.preferences.length === 0) {
    body = <p className={styles.muted}>Found the command-line data{preview.path ? ` at ${preview.path}` : ""}, but it has no recipes or preferences to bring in.</p>;
  } else {
    body = (
      <>
        {preview.recipes.length > 0 && (
          <fieldset className={styles.fieldset}>
            <legend>Recipes</legend>
            <div className={styles.selectRow}>
              <Button variant="ghost" onClick={() => setPicked(new Set(importable.map((r) => r.cli_id)))} disabled={importable.length === 0 || busy}>
                Select all
              </Button>
              <Button variant="ghost" onClick={() => setPicked(new Set())} disabled={picked.size === 0 || busy}>
                Select none
              </Button>
            </div>
            <ul className={styles.recipeList}>
              {preview.recipes.map((r) => (
                <li key={r.cli_id}>
                  <Checkbox
                    label={r.title}
                    hint={
                      <span className="tnum">
                        {r.servings} {r.servings === 1 ? "serving" : "servings"}
                      </span>
                    }
                    checked={r.already_imported || picked.has(r.cli_id)}
                    disabled={r.already_imported || busy}
                    onChange={(e) => toggle(r.cli_id, e.target.checked)}
                  />
                  {r.already_imported && <Chip tone="cardamom">Already imported</Chip>}
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        {preview.preferences.length > 0 && (
          <Checkbox
            label="Include preferences"
            hint={`${preview.preferences.length} saved ${preview.preferences.length === 1 ? "preference" : "preferences"}: ${preview.preferences
              .slice(0, 5)
              .map((p) => p.value)
              .join(", ")}${preview.preferences.length > 5 ? ", and more" : ""}`}
            checked={prefs}
            disabled={busy}
            onChange={(e) => setPrefs(e.target.checked)}
          />
        )}
        <div>
          <Button variant="primary" loading={busy} disabled={nothingToDo} onClick={run}>
            {picked.size > 0 ? `Import ${picked.size} ${picked.size === 1 ? "recipe" : "recipes"}` : "Import"}
          </Button>
        </div>
      </>
    );
  }

  return (
    <section className={styles.section} aria-labelledby="p-cli">
      <h2 id="p-cli">Bring in your CLI recipes</h2>
      {available !== false && !configError && (
        <p className={styles.muted}>
          Copy recipes and preferences from the command-line version of Cooking Assistant on this computer. Nothing is
          imported until you press Import.
        </p>
      )}
      {result && <Banner tone={result.ok ? "success" : "danger"}>{result.text}</Banner>}
      {body}
    </section>
  );
}
