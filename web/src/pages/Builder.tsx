import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Check, Mic, MicOff, Pencil, Plus, Send, Trash2, X } from "lucide-react";
import { ApiError, createDraft, deleteDraft, draftCommand, getDraft, putDraft, saveDraft } from "../api/client";
import type { Draft } from "../api/types";
import { useAsync } from "../api/useAsync";
import { errorText, plural } from "../components/book/util";
import shared from "../components/book/shared.module.css";
import { useKitchen, useKitchenFocus, useVoice } from "../kitchen";
import { usePageTitle } from "../layout/ShellMeta";
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  Input,
  Skeleton,
  SkeletonLines,
  Stepper,
  useToast,
} from "../components/ui";
import styles from "./Builder.module.css";

export default function Builder() {
  const { id } = useParams();
  if (id === undefined) return <NewDraft />;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return <NotHere />;
  return <DraftEditor key={n} id={n} />;
}

function NotHere() {
  return (
    <div className={shared.page}>
      <EmptyState
        title="That unfinished recipe isn't here"
        description="It may have been saved or discarded already. Saved recipes are in your recipe book."
        action={<Link to="/recipes">Back to your recipes</Link>}
      />
    </div>
  );
}

/** /recipes/new: opens a fresh draft on the server, then moves to its own address so a reload keeps it. */
function NewDraft() {
  const navigate = useNavigate();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    createDraft()
      .then((d) => navigate(`/drafts/${d.id}`, { replace: true }))
      .catch((err) => setError(errorText(err, "Couldn't start a new recipe. Try again.")));
  }, [navigate, attempt]);

  return (
    <div className={shared.page}>
      <h1>New recipe</h1>
      {error ? (
        <Banner
          tone="danger"
          title="Couldn't start a new recipe."
          action={
            <Button
              onClick={() => {
                started.current = false;
                setError(null);
                setAttempt((a) => a + 1);
              }}
            >
              Try again
            </Button>
          }
        >
          {error}
        </Banner>
      ) : (
        <div role="status" aria-label="Starting a new recipe" className={shared.skeletons}>
          <Skeleton height={48} width="60%" />
          <SkeletonLines lines={4} />
        </div>
      )}
    </div>
  );
}

function DraftEditor({ id }: { id: number }) {
  const navigate = useNavigate();
  const toast = useToast();
  useKitchenFocus("builder", { draftId: id });
  const voice = useVoice();

  const q = useAsync(() => getDraft(id), [id]);
  const live = useKitchen((s) => s.draft);
  const partial = useKitchen((s) => s.partial);
  const lastLine = useKitchen((s) => s.transcript[s.transcript.length - 1]);

  // Prefer the live copy from the server push when it is at least as new as what we fetched.
  const draft: Draft | null = live && live.id === id && (!q.data || live.rev >= q.data.rev) ? live : q.data;
  usePageTitle(draft?.title.trim() || "New recipe");

  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const [command, setCommand] = useState("");
  const [sending, setSending] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [confirmSave, setConfirmSave] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);

  // Show what the assistant says to a spoken command, but not a line from before this page opened.
  const firstLine = useRef(lastLine?.id);
  useEffect(() => {
    if (lastLine && lastLine.id !== firstLine.current && lastLine.role === "assistant") setReply(lastLine.text);
  }, [lastLine]);

  // "Save it" was said: wait for the explicit confirmation.
  const pendingSave = draft?.pending_save ?? false;
  useEffect(() => {
    if (pendingSave) setConfirmSave(true);
  }, [pendingSave]);

  const shownReply = reply ?? draft?.last_reply ?? null;

  async function put(next: { title?: string; servings?: number | null; ingredients?: string[]; prep?: string[]; steps?: string[] }): Promise<boolean> {
    if (!draft) return false;
    setBusy(true);
    try {
      const saved = await putDraft(id, {
        title: next.title ?? draft.title,
        servings: next.servings === undefined ? draft.servings : next.servings,
        ingredients: next.ingredients ?? draft.ingredient_lines,
        prep: next.prep ?? draft.prep.map((s) => s.instruction),
        steps: next.steps ?? draft.steps.map((s) => s.instruction),
        rev: draft.rev,
      });
      q.setData(saved);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        q.reload();
        toast.info("This recipe changed while you were editing. The latest version is showing. Make your change again.");
      } else {
        toast.error(errorText(err, "Couldn't save that change. Try again."));
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function send(text: string) {
    const t = text.trim();
    if (!t) return;
    setSending(true);
    setCommandError(null);
    try {
      const r = await draftCommand(id, t);
      q.setData(r.draft);
      setReply(r.reply);
      setCommand("");
    } catch (err) {
      setCommandError(errorText(err, "That didn't go through. Try again."));
    } finally {
      setSending(false);
    }
  }

  async function save() {
    setSaving(true);
    setSaveError(null);
    try {
      const r = await saveDraft(id);
      toast.success(`Saved ${r.title} to your recipes.`);
      navigate(`/recipes/${r.id}`, { replace: true });
    } catch (err) {
      setSaving(false);
      setSaveError(errorText(err, "Couldn't save the recipe. Try again."));
    }
  }

  async function discard() {
    setDiscarding(true);
    setDiscardError(null);
    try {
      await deleteDraft(id);
      toast.info("Unfinished recipe discarded.");
      navigate("/recipes", { replace: true });
    } catch (err) {
      setDiscarding(false);
      setDiscardError(errorText(err, "Couldn't discard it. Try again."));
    }
  }

  if (q.error && !draft) {
    return q.error.status === 404 ? (
      <NotHere />
    ) : (
      <div className={shared.page}>
        <Banner tone="danger" title="Couldn't load this recipe." action={<Button onClick={q.reload}>Try again</Button>}>
          {q.error.detail}
        </Banner>
      </div>
    );
  }
  if (!draft) {
    return (
      <div className={shared.page}>
        <div role="status" aria-label="Loading your unfinished recipe" className={shared.skeletons}>
          <Skeleton height={48} width="60%" />
          <SkeletonLines lines={5} />
        </div>
      </div>
    );
  }

  const title = draft.title.trim();
  const nIng = draft.ingredients.length;
  const nSteps = draft.steps.length;
  const canSave = Boolean(title) && nIng > 0 && nSteps > 0;
  const missing = [!title && "a title", nIng === 0 && "an ingredient", nSteps === 0 && "a step"].filter(Boolean) as string[];

  return (
    <div className={styles.layout}>
      <div className={styles.head}>
        <div className={styles.headRow}>
          <h1>{title || "New recipe"}</h1>
          <div className={shared.headActions}>
            <Button variant="primary" onClick={() => setConfirmSave(true)} disabled={busy}>
              Save recipe
            </Button>
            <Button variant="danger" icon={<Trash2 size={20} strokeWidth={1.75} />} onClick={() => setConfirmDiscard(true)}>
              Discard
            </Button>
          </div>
        </div>
        <p className={shared.muted}>
          This stays on the server while you work, so you can close the page and come back from your recipe list.
        </p>
        <div className={styles.titleRow}>
          <TitleField value={draft.title} disabled={busy} onCommit={(t) => put({ title: t })} />
          <div className={styles.servings}>
            <span className={styles.servingsLabel}>Servings</span>
            <Stepper
              label="Servings"
              value={draft.servings}
              onChange={(n) => void put({ servings: n })}
              disabled={busy}
              startAt={4}
              emptyText="Not set"
              unit="servings"
            />
          </div>
        </div>
      </div>

      <section className={styles.dictate} aria-labelledby="bd-dictate">
        <h2 id="bd-dictate">Dictate or type</h2>
        <div className={styles.micRow}>
          {voice.supported ? (
            <Button
              className={styles.micBtn}
              aria-pressed={voice.listening}
              loading={voice.mic === "starting"}
              icon={voice.listening ? <MicOff size={20} strokeWidth={1.75} /> : <Mic size={20} strokeWidth={1.75} />}
              onClick={() => void voice.toggleListening()}
            >
              {voice.listening ? "Stop listening" : "Start listening"}
            </Button>
          ) : (
            <p className={shared.muted}>Voice needs a secure page. Typing works the same way.</p>
          )}
          {voice.listening && (
            <p className={styles.heard} aria-live="off">
              {partial || "Say ‘Hey Chef’, then dictate."}
            </p>
          )}
        </div>
        {voice.error && (
          <Banner tone="warning" onDismiss={voice.clearError}>
            {voice.error}
          </Banner>
        )}
        <form
          className={styles.cmdForm}
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            void send(command);
          }}
        >
          <Field label="Tell it what to change" error={commandError}>
            <Input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="e.g. add two cloves of garlic"
              disabled={sending}
              autoComplete="off"
              enterKeyHint="send"
            />
          </Field>
          <Button
            type="submit"
            variant="primary"
            loading={sending}
            disabled={!command.trim()}
            icon={<Send size={20} strokeWidth={1.75} />}
            aria-label="Send"
          />
        </form>
        <div className={styles.reply} role="status" aria-live="polite" aria-label="Reply">
          {shownReply ?? <span className={styles.replyEmpty}>Replies show up here.</span>}
        </div>
        <p className={styles.hints}>
          Try: "add two cloves of garlic", "change that to one", "read the ingredients back" or "remove the last
          step".
        </p>
      </section>

      <div className={styles.content}>
        <ItemList
          heading="Ingredients"
          noun="ingredient"
          items={draft.ingredient_lines}
          busy={busy}
          onSave={(i, t) => put({ ingredients: draft.ingredient_lines.map((l, j) => (j === i ? t : l)) })}
          onRemove={(i) => put({ ingredients: draft.ingredient_lines.filter((_, j) => j !== i) })}
          onAdd={(t) => put({ ingredients: [...draft.ingredient_lines, t] })}
          placeholder="Add an ingredient, like 2 cloves garlic"
          emptyText="No ingredients yet. Add one below or say it."
        />
        <ItemList
          heading="Prep"
          noun="prep job"
          items={draft.prep.map((s) => s.instruction)}
          busy={busy}
          onSave={(i, t) => put({ prep: draft.prep.map((s, j) => (j === i ? t : s.instruction)) })}
          onRemove={(i) => put({ prep: draft.prep.filter((_, j) => j !== i).map((s) => s.instruction) })}
          onAdd={(t) => put({ prep: [...draft.prep.map((s) => s.instruction), t] })}
          placeholder="Add a prep job, like soaking the rice"
          emptyText="No prep jobs. Optional: soaking, chopping, anything to do before cooking starts."
        />
        <ItemList
          heading="Steps"
          noun="step"
          numbered
          items={draft.steps.map((s) => s.instruction)}
          busy={busy}
          onSave={(i, t) => put({ steps: draft.steps.map((s, j) => (j === i ? t : s.instruction)) })}
          onRemove={(i) => put({ steps: draft.steps.filter((_, j) => j !== i).map((s) => s.instruction) })}
          onAdd={(t) => put({ steps: [...draft.steps.map((s) => s.instruction), t] })}
          placeholder="Add a step, like heat the ghee"
          emptyText="No steps yet. Add one below or say it."
        />
      </div>

      <Dialog
        open={confirmSave}
        onClose={() => !saving && setConfirmSave(false)}
        title={canSave ? `Save ${title}?` : "Not ready to save yet"}
        description={
          canSave
            ? `Save ${title} with ${plural(nIng, "ingredient")} and ${plural(nSteps, "step")} to your recipes?`
            : `This recipe still needs ${missing.join(", ")}.`
        }
        actions={
          <>
            <Button variant="ghost" onClick={() => setConfirmSave(false)} disabled={saving}>
              {canSave ? "Keep editing" : "Back to editing"}
            </Button>
            {canSave && (
              <Button variant="primary" loading={saving} onClick={() => void save()}>
                Save recipe
              </Button>
            )}
          </>
        }
      >
        {saveError && <Banner tone="danger">{saveError}</Banner>}
      </Dialog>

      <Dialog
        open={confirmDiscard}
        onClose={() => !discarding && setConfirmDiscard(false)}
        tone="danger"
        title="Discard this unfinished recipe?"
        description={`${title || "This recipe"} with ${plural(nIng, "ingredient")} and ${plural(nSteps, "step")} will be thrown away. This can't be undone.`}
        actions={
          <>
            <Button variant="ghost" onClick={() => setConfirmDiscard(false)} disabled={discarding}>
              Keep it
            </Button>
            <Button variant="danger" loading={discarding} onClick={() => void discard()}>
              Discard recipe
            </Button>
          </>
        }
      >
        {discardError && <Banner tone="danger">{discardError}</Banner>}
      </Dialog>
    </div>
  );
}

function TitleField({ value, disabled, onCommit }: { value: string; disabled: boolean; onCommit: (t: string) => Promise<boolean> }) {
  const [text, setText] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value);
  }, [value]);
  function commit() {
    focused.current = false;
    const t = text.trim();
    if (t === value.trim()) {
      setText(value);
      return;
    }
    void onCommit(t).then((ok) => {
      if (!ok) setText(value);
    });
  }
  return (
    <Field label="Title">
      <Input
        value={text}
        disabled={disabled}
        placeholder="Name this recipe"
        autoComplete="off"
        enterKeyHint="done"
        onFocus={() => (focused.current = true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
    </Field>
  );
}

interface ItemListProps {
  heading: string;
  noun: string;
  items: string[];
  busy: boolean;
  numbered?: boolean;
  placeholder: string;
  emptyText: string;
  onSave: (index: number, text: string) => Promise<boolean>;
  onRemove: (index: number) => Promise<boolean>;
  onAdd: (text: string) => Promise<boolean>;
}

function ItemList({ heading, noun, items, busy, numbered, placeholder, emptyText, onSave, onRemove, onAdd }: ItemListProps) {
  const [editing, setEditing] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [add, setAdd] = useState("");
  const headingId = `bd-${noun.replace(/\s+/g, "-")}`;
  const ListTag = numbered ? "ol" : "ul";

  // The list changed under an open edit (a spoken command): close it rather than edit the wrong line.
  const sig = items.join("\n");
  const sigRef = useRef(sig);
  useEffect(() => {
    if (sigRef.current !== sig) {
      sigRef.current = sig;
      setEditing(null);
    }
  }, [sig]);

  async function commitEdit(i: number) {
    const t = text.trim();
    if (!t || t === items[i]) {
      setEditing(null);
      return;
    }
    if (await onSave(i, t)) setEditing(null);
  }

  return (
    <section className={styles.listWrap} aria-labelledby={headingId}>
      <h2 id={headingId}>{heading}</h2>
      {items.length === 0 ? (
        <p className={styles.emptyList}>{emptyText}</p>
      ) : (
        <ListTag className={styles.items}>
          {items.map((line, i) => (
            <li key={`${i}-${line}`} className={styles.item}>
              {numbered && (
                <span className={styles.num} aria-hidden="true">
                  {i + 1}
                </span>
              )}
              {editing === i ? (
                <form
                  className={styles.editForm}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void commitEdit(i);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setEditing(null);
                  }}
                >
                  <Input
                    aria-label={`Edit ${noun} ${i + 1}`}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    autoFocus
                    disabled={busy}
                    autoComplete="off"
                  />
                  <IconButton type="submit" label="Save change" variant="primary" disabled={busy || !text.trim()} icon={<Check size={20} strokeWidth={1.75} />} />
                  <IconButton label="Cancel change" onClick={() => setEditing(null)} icon={<X size={20} strokeWidth={1.75} />} />
                </form>
              ) : (
                <>
                  <span className={styles.itemText}>{line}</span>
                  <IconButton
                    label={`Edit ${noun} ${i + 1}: ${line}`}
                    disabled={busy}
                    icon={<Pencil size={20} strokeWidth={1.75} />}
                    onClick={() => {
                      setEditing(i);
                      setText(line);
                    }}
                  />
                  <IconButton
                    label={`Remove ${noun} ${i + 1}: ${line}`}
                    variant="danger"
                    disabled={busy}
                    icon={<Trash2 size={20} strokeWidth={1.75} />}
                    onClick={() => void onRemove(i)}
                  />
                </>
              )}
            </li>
          ))}
        </ListTag>
      )}
      <form
        className={styles.addForm}
        onSubmit={(e) => {
          e.preventDefault();
          const t = add.trim();
          if (!t) return;
          void onAdd(t).then((ok) => ok && setAdd(""));
        }}
      >
        <Input
          aria-label={`Add ${noun}`}
          value={add}
          onChange={(e) => setAdd(e.target.value)}
          placeholder={placeholder}
          disabled={busy}
          autoComplete="off"
          enterKeyHint="done"
        />
        <Button type="submit" icon={<Plus size={20} strokeWidth={1.75} />} disabled={busy || !add.trim()}>
          Add
        </Button>
      </form>
    </section>
  );
}
