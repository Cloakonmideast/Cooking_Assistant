import { Plus, Trash2 } from "lucide-react";
import type { Step } from "../../api/types";
import { Banner, Button, IconButton, Chip, Input, Textarea } from "../ui";
import styles from "./RecipeParts.module.css";

export function IngredientLines({ lines, label = "Ingredients" }: { lines: string[]; label?: string }) {
  return (
    <ul className={styles.lines} aria-label={label}>
      {lines.map((l, i) => (
        <li key={i}>{l}</li>
      ))}
    </ul>
  );
}

export function StepList({ steps, label, anchorPrefix }: { steps: Step[]; label: string; anchorPrefix?: string }) {
  return (
    <ol className={styles.steps} aria-label={label}>
      {steps.map((s, i) => (
        <li key={i} id={anchorPrefix ? `${anchorPrefix}-${i + 1}` : undefined}>
          <span className={styles.num} aria-hidden="true">
            {i + 1}
          </span>
          <div className={styles.stepBody}>
            <p>{s.instruction}</p>
            {s.timer_minutes ? <Chip>{s.timer_minutes} min timer</Chip> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Dietary conflicts against the signed-in profile. Never dismissible. */
export function WarningBanner({ warnings, title = "Check this against your profile" }: { warnings: string[]; title?: string }) {
  if (warnings.length === 0) return null;
  return (
    <Banner tone="danger" title={title}>
      <ul className={styles.warnList}>
        {warnings.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>
    </Banner>
  );
}

export interface EditableStep {
  key: number;
  instruction: string;
  timer: string; // minutes as typed
}

let nextKey = 1;
export const toEditable = (steps: Step[]): EditableStep[] =>
  steps.map((s) => ({ key: nextKey++, instruction: s.instruction, timer: s.timer_minutes ? String(s.timer_minutes) : "" }));

export function fromEditable(steps: EditableStep[]): Step[] {
  return steps
    .map((s) => ({ instruction: s.instruction.trim(), timer: Number(s.timer) }))
    .filter((s) => s.instruction)
    .map((s) => ({ instruction: s.instruction, timer_minutes: s.timer > 0 ? s.timer : null }));
}

/** Row-based editor for a list of steps, each with an optional timer. */
export function StepsEditor({
  steps,
  onChange,
  noun,
  disabled,
}: {
  steps: EditableStep[];
  onChange: (steps: EditableStep[]) => void;
  noun: string;
  disabled?: boolean;
}) {
  const set = (i: number, patch: Partial<EditableStep>) => onChange(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <div className={styles.editor}>
      {steps.map((s, i) => (
        <div className={styles.editRow} key={s.key}>
          <div className={styles.editFields}>
            <Textarea
              rows={2}
              aria-label={`${noun} ${i + 1}`}
              value={s.instruction}
              disabled={disabled}
              onChange={(e) => set(i, { instruction: e.target.value })}
            />
            <label className={styles.timerField}>
              Timer, minutes
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                value={s.timer}
                placeholder="None"
                disabled={disabled}
                onChange={(e) => set(i, { timer: e.target.value })}
              />
            </label>
          </div>
          <IconButton
            label={`Remove ${noun.toLowerCase()} ${i + 1}`}
            icon={<Trash2 size={20} strokeWidth={1.75} />}
            variant="danger"
            disabled={disabled}
            onClick={() => onChange(steps.filter((_, j) => j !== i))}
          />
        </div>
      ))}
      <div>
        <Button
          icon={<Plus size={20} strokeWidth={1.75} />}
          disabled={disabled}
          onClick={() => onChange([...steps, { key: nextKey++, instruction: "", timer: "" }])}
        >
          Add {noun.toLowerCase()}
        </Button>
      </div>
    </div>
  );
}
