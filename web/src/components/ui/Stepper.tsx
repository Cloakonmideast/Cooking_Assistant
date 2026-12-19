import { Minus, Plus } from "lucide-react";
import styles from "./Stepper.module.css";

export interface StepperProps {
  /** null means "not set"; emptyText is shown and the first tap lands on startAt. */
  value: number | null;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Accessible name of the group, e.g. "Servings". */
  label: string;
  decreaseLabel?: string;
  increaseLabel?: string;
  /** Text shown beside the number, e.g. "servings". */
  unit?: string;
  emptyText?: string;
  startAt?: number;
  /** lg = 64px buttons for cooking controls. */
  size?: "md" | "lg";
  disabled?: boolean;
}

export function Stepper({
  value,
  onChange,
  min = 1,
  max = 99,
  step = 1,
  label,
  decreaseLabel = `Decrease ${label.toLowerCase()}`,
  increaseLabel = `Increase ${label.toLowerCase()}`,
  unit,
  emptyText = "Not set",
  startAt,
  size = "md",
  disabled,
}: StepperProps) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const dec = () => onChange(value === null ? clamp(startAt ?? min) : clamp(value - step));
  const inc = () => onChange(value === null ? clamp(startAt ?? min) : clamp(value + step));
  return (
    <div role="group" aria-label={label} className={[styles.root, styles[size]].join(" ")}>
      <button
        type="button"
        className={styles.btn}
        onClick={dec}
        disabled={disabled || (value !== null && value <= min)}
        aria-label={decreaseLabel}
      >
        <Minus size={22} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <output className={styles.value} aria-live="polite">
        {value === null ? (
          <span className={styles.empty}>{emptyText}</span>
        ) : (
          <>
            <span className={styles.num}>{value}</span>
            {unit && <span className={styles.unit}>{unit}</span>}
          </>
        )}
      </output>
      <button
        type="button"
        className={styles.btn}
        onClick={inc}
        disabled={disabled || (value !== null && value >= max)}
        aria-label={increaseLabel}
      >
        <Plus size={22} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
}
