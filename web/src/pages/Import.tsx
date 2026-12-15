import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { FileUp } from "lucide-react";
import { ApiError, getConfig, importConfirm, importPreviewFile, importPreviewUrl } from "../api/client";
import type { ImportPreview } from "../api/types";
import { useAsync } from "../api/useAsync";
import { IngredientLines, StepList } from "../components/book/RecipeParts";
import { errorText } from "../components/book/util";
import shared from "../components/book/shared.module.css";
import btn from "../components/ui/Button.module.css";
import { Banner, Button, Field, Input, SkeletonLines, Skeleton, Stepper, useToast } from "../components/ui";
import styles from "./Import.module.css";

/** Plain-words reasons for the failures the import can hit. */
function importErrorText(err: unknown, source: "link" | "file"): string {
  if (!(err instanceof ApiError)) return "The import didn't finish. Try again.";
  if (err.unreachable) return err.detail;
  if (err.status === 413) return "That file is too big to read. Try a smaller file, or a photo of just the recipe.";
  if (err.status === 422) {
    return source === "link"
      ? `That address can't be opened from here. It may point to a private or blocked address, or it isn't a web link. ${err.detail}`
      : `That file can't be used. ${err.detail}`;
  }
  if (err.status === 502) {
    return source === "link"
      ? "Couldn't read a recipe from that page. The site may block automated reading, or the page may not contain a recipe. Try another link, or save the page and upload it as a file."
      : "Couldn't read a recipe from that file. Try a clearer photo or a text version.";
  }
  return err.detail;
}

export default function Import() {
  const navigate = useNavigate();
  const toast = useToast();
  const configQ = useAsync((signal) => getConfig(signal), []);
  const media = configQ.data?.import_media ?? false;

  const [url, setUrl] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [reading, setReading] = useState<null | { what: string }>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [title, setTitle] = useState("");
  const [servings, setServings] = useState<number>(1);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (preview) headingRef.current?.focus();
  }, [preview]);

  function accept(p: ImportPreview) {
    setPreview(p);
    setTitle(p.recipe.title);
    setServings(p.recipe.servings || 1);
    setSaveError(null);
  }

  async function readUrl(e: FormEvent) {
    e.preventDefault();
    const value = url.trim();
    if (!value) {
      setUrlError("Paste a link to a recipe page.");
      return;
    }
    if (!/^https?:\/\//i.test(value)) {
      setUrlError("The link should start with http:// or https://.");
      return;
    }
    setUrlError(null);
    setError(null);
    setReading({ what: "the page" });
    try {
      accept(await importPreviewUrl(value));
    } catch (err) {
      setError(importErrorText(err, "link"));
    } finally {
      setReading(null);
    }
  }

  async function readFile(file: File) {
    setError(null);
    setReading({ what: file.name });
    try {
      accept(await importPreviewFile(file));
    } catch (err) {
      setError(importErrorText(err, "file"));
    } finally {
      setReading(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function save() {
    if (!preview) return;
    setSaving(true);
    setSaveError(null);
    const edits: { title?: string; servings?: number } = {};
    if (title.trim() && title.trim() !== preview.recipe.title) edits.title = title.trim();
    if (servings !== preview.recipe.servings) edits.servings = servings;
    try {
      const r = await importConfirm(preview.preview_id, edits);
      toast.success(`Saved ${r.title} to your recipes.`);
      navigate(`/recipes/${r.id}`);
    } catch (err) {
      setSaving(false);
      setSaveError(errorText(err, "Couldn't save the recipe. Try again."));
    }
  }

  if (preview) {
    const r = preview.recipe;
    return (
      <div className={[shared.page, styles.page].join(" ")}>
        <div className={styles.previewHead}>
          <h1 ref={headingRef} tabIndex={-1}>
            Check the recipe before saving
          </h1>
          <p className={styles.how}>
            Read from {preview.how}. Source: {preview.source}. Nothing is saved until you press Save.
          </p>
        </div>

        {preview.warnings.length > 0 && (
          <div className={styles.warnings}>
            {preview.warnings.map((w, i) => (
              <Banner key={i} tone="warning">
                {w}
              </Banner>
            ))}
          </div>
        )}

        <div className={styles.editRow}>
          <Field label="Title">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} disabled={saving} autoComplete="off" />
          </Field>
          <div>
            <p style={{ fontWeight: 600, marginBottom: "var(--space-2)" }} id="imp-serv">
              Servings
            </p>
            <Stepper label="Servings" value={servings} onChange={setServings} disabled={saving} />
          </div>
        </div>

        <section className={shared.section} aria-labelledby="imp-ing">
          <h2 id="imp-ing">Ingredients</h2>
          {preview.ingredient_lines.length > 0 ? (
            <IngredientLines lines={preview.ingredient_lines} />
          ) : (
            <p className={shared.muted}>No ingredients were found. You can add them after saving.</p>
          )}
        </section>
        {r.prep.length > 0 && (
          <section className={shared.section} aria-labelledby="imp-prep">
            <h2 id="imp-prep">Prep</h2>
            <StepList steps={r.prep} label="Prep" />
          </section>
        )}
        <section className={shared.section} aria-labelledby="imp-steps">
          <h2 id="imp-steps">Steps</h2>
          {r.steps.length > 0 ? (
            <StepList steps={r.steps} label="Steps" />
          ) : (
            <p className={shared.muted}>No steps were found. You can add them after saving.</p>
          )}
        </section>

        {saveError && <Banner tone="danger">{saveError}</Banner>}
        <div className={styles.saveRow}>
          <Button variant="primary" size="lg" loading={saving} onClick={() => void save()}>
            Save to my recipes
          </Button>
          <Button variant="ghost" disabled={saving} onClick={() => setPreview(null)}>
            Start over
          </Button>
        </div>
      </div>
    );
  }

  const busy = reading !== null;
  return (
    <div className={[shared.page, styles.page].join(" ")}>
      <h1>Import a recipe</h1>

      <form className={styles.form} onSubmit={(e) => void readUrl(e)} noValidate>
        <div className={styles.urlRow}>
          <Field label="Link to a recipe page" error={urlError}>
            <Input
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (urlError) setUrlError(null);
              }}
              placeholder="https://example.com/jeera-rice"
              disabled={busy}
              autoComplete="off"
            />
          </Field>
          <Button type="submit" variant="primary" loading={reading?.what === "the page"} disabled={busy && reading?.what !== "the page"} className={styles.urlBtn}>
            Read the page
          </Button>
        </div>
      </form>

      <p className={styles.or}>or</p>

      <div className={styles.fileRow}>
        <label className={[btn.button, btn.secondary, btn.md, styles.fileLabel].join(" ")} aria-disabled={busy || undefined}>
          <FileUp size={20} strokeWidth={1.75} aria-hidden="true" />
          <span>Choose a file</span>
          <input
            ref={fileRef}
            type="file"
            className={styles.fileInput}
            disabled={busy}
            accept={media ? ".txt,.md,.html,.htm,.json,.pdf,image/*,video/*" : ".txt,.md,.html,.htm,.json"}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void readFile(f);
            }}
          />
        </label>
        <p className={[shared.muted, shared.small].join(" ")}>
          {configQ.data && !media
            ? "Text and web page files work here. Photos, PDFs and video need a vision or speech provider, which isn't set up."
            : "A text or web page file, or a photo, PDF or video of the recipe."}
        </p>
      </div>

      {reading && (
        <div role="status" className={shared.skeletons}>
          <p>Reading {reading.what}. This can take a little while.</p>
          <Skeleton height={28} width="50%" />
          <SkeletonLines lines={4} />
        </div>
      )}
      {error && (
        <Banner tone="danger" title="Couldn't import that recipe." onDismiss={() => setError(null)}>
          {error}
        </Banner>
      )}
    </div>
  );
}
