import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Banner, Button, Dialog, Field, Input } from "../ui";
import { ApiError, discardCookChanges, saveCook } from "../../api/client";
import { useCook } from "./context";
import { defaultSaveTitle } from "./cookModel";
import styles from "./Panels.module.css";

/** What differs from the recipe, plus Save as my recipe and Discard changes. */
export function ChangesPanel() {
  const { cook, openModal } = useCook();
  const navigate = useNavigate();
  const changed = cook.changes.length > 0 || cook.modified;

  return (
    <section className={styles.block} aria-labelledby="changes-heading">
      <h2 id="changes-heading" className={styles.heading}>
        Changes
      </h2>

      {cook.saved_recipe && (
        <Banner
          tone="success"
          title="Saved to your recipes"
          action={
            <Button onClick={() => navigate(`/recipes/${cook.saved_recipe?.recipe_id}`)}>Open {cook.saved_recipe.title}</Button>
          }
        >
          Your version is its own recipe. The original is unchanged.
        </Banner>
      )}

      {cook.changes.length > 0 ? (
        <ul className={styles.changes}>
          {cook.changes.map((c, i) => (
            <li key={`${c.kind}-${i}`}>
              <p className={styles.changeText}>{c.summary}</p>
              {c.steps.length > 0 && (
                <p className={styles.quiet}>
                  {c.steps.length === 1 ? "Used in step" : "Used in steps"} {c.steps.join(", ")}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.quiet}>{changed ? "Your copy differs from the recipe." : "No changes. This is the recipe as it was written."}</p>
      )}

      {changed && (
        <div className={styles.actionsRow}>
          <Button variant="primary" onClick={() => openModal({ kind: "save" })}>
            Save as my recipe
          </Button>
          <Button variant="danger" onClick={() => openModal({ kind: "discard" })}>
            Discard changes
          </Button>
        </div>
      )}
    </section>
  );
}

export function SaveDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { cook } = useCook();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ recipe_id: number; title: string; created: boolean } | null>(null);

  useEffect(() => {
    if (open) {
      setTitle(defaultSaveTitle(cook.title));
      setBusy(false);
      setError(null);
      setResult(null);
    }
    // Reset when it opens only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await saveCook(cook.id, title.trim() || undefined));
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Couldn't save it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={result ? "Saved" : "Save as my recipe"}
      description={
        result
          ? undefined
          : "This saves your version, with the changes you made, as a new recipe in your book. The original recipe is never changed."
      }
      actions={
        result ? (
          <>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
            <Button variant="primary" onClick={() => navigate(`/recipes/${result.recipe_id}`)}>
              Open recipe
            </Button>
            <Button onClick={() => navigate(`/recipes/${result.recipe_id}/publish`)}>Preview public post</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form="save-form" variant="primary" loading={busy}>
              Save recipe
            </Button>
          </>
        )
      }
    >
      {result ? (
        <Banner tone="success" title={result.created ? `Saved as “${result.title}”` : "Already saved"}>
          {result.created
            ? "It's in your recipe book. The original recipe is unchanged."
            : `This version was already in your recipe book as “${result.title}”, so nothing new was added.`}
        </Banner>
      ) : (
        <form
          id="save-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          noValidate
        >
          <Field label="Recipe title" error={error}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" />
          </Field>
        </form>
      )}
    </Dialog>
  );
}

export function DiscardDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { cook, adoptCook } = useCook();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setBusy(false);
      setError(null);
    }
  }, [open]);

  async function discard() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      adoptCook(await discardCookChanges(cook.id));
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : "Couldn't discard the changes. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      tone="danger"
      title="Discard your changes?"
      description="The recipe goes back to how it was written. Your place in the steps and your timers stay as they are. The original recipe is never changed either way."
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Keep my changes
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void discard()}>
            Discard changes
          </Button>
        </>
      }
    >
      {error && <Banner tone="danger">{error}</Banner>}
    </Dialog>
  );
}
