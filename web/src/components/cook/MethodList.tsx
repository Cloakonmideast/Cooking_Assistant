import { useEffect, useState, type FormEvent } from "react";
import { Clock, Pencil } from "lucide-react";
import { Banner, Button, Chip, Dialog, Field, IconButton, Textarea } from "../ui";
import { useCook } from "./context";
import { changesForStep, minutesLabel } from "./cookModel";
import styles from "./Panels.module.css";

/** All the steps, with the current one marked while cooking. */
export function MethodList() {
  const { cook, openModal } = useCook();
  const cooking = cook.stage === "cooking";
  return (
    <section className={styles.block} aria-labelledby="method-heading">
      <h2 id="method-heading" className={styles.heading}>
        Method
      </h2>
      <ol className={styles.steps}>
        {cook.steps.map((step, i) => {
          const current = cooking && i === cook.step_index;
          const changes = changesForStep(cook, step);
          return (
            <li key={step.number} className={styles.stepItem} data-current={current ? "" : undefined} aria-current={current ? "step" : undefined}>
              <span className={styles.stepNo} aria-hidden="true">
                {step.number}
              </span>
              <div className={styles.stepBody}>
                <p className={styles.stepText}>
                  <span className="sr-only">Step {step.number}. </span>
                  {step.text}
                </p>
                <div className={styles.stepMeta}>
                  {step.timer_minutes != null && (
                    <Chip icon={<Clock size={16} strokeWidth={1.75} aria-hidden="true" />}>{minutesLabel(step.timer_minutes)}</Chip>
                  )}
                  {step.changed && <Chip tone="neutral">Changed</Chip>}
                  {current && <Chip tone="turmeric">Now</Chip>}
                </div>
                {changes.length > 0 && <p className={styles.quiet}>{changes.map((c) => c.summary).join(". ")}</p>}
              </div>
              <IconButton
                label={`Edit step ${step.number}`}
                icon={<Pencil size={20} strokeWidth={1.75} />}
                onClick={() => openModal({ kind: "step", number: step.number })}
              />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

export function StepDialog({ number, onClose }: { number: number | null; onClose: () => void }) {
  const { cook, run } = useCook();
  const open = number !== null;
  const step = number !== null ? cook.steps.find((s) => s.number === number) : undefined;
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open && step) {
      setText(step.text);
      setError(null);
      setBusy(false);
    }
    // Reset when it opens for a step, not on every cook update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, number]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!step || busy) return;
    if (!text.trim()) return setError("A step can't be empty. Type what to do, or close this to keep the old step.");
    if (text.trim() === step.text.trim()) return setError("Nothing is different yet. Change the words, then save.");
    setBusy(true);
    setError(null);
    const r = await run("edit_step", { number: step.number, text: text.trim() }, { quiet: true });
    setBusy(false);
    if (r.ok) onClose();
    else setError(r.message ?? "That didn't work. Try again.");
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={step ? `Edit step ${step.number}` : "Edit step"}
      description="This changes your copy for this cook. The saved recipe stays as it is."
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="step-form" variant="primary" loading={busy}>
            Save step
          </Button>
        </>
      }
    >
      <form id="step-form" onSubmit={(e) => void submit(e)} noValidate className={styles.formStack}>
        <Field label="What to do">
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} />
        </Field>
        {error && <Banner tone="danger">{error}</Banner>}
      </form>
    </Dialog>
  );
}
