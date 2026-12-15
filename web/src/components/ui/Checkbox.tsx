import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { Check } from "lucide-react";
import styles from "./Checkbox.module.css";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "children"> {
  label: ReactNode;
  /** Quiet second line under the label. */
  hint?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function Checkbox({ label, hint, className, id, ref, disabled, ...rest }: CheckboxProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = hint ? `${inputId}-hint` : undefined;
  return (
    <div className={[styles.row, disabled && styles.disabled, className].filter(Boolean).join(" ")}>
      <span className={styles.boxWrap}>
        <input
          {...rest}
          ref={ref}
          id={inputId}
          type="checkbox"
          disabled={disabled}
          aria-describedby={hintId}
          className={styles.input}
        />
        <span className={styles.box} aria-hidden="true">
          <Check size={18} strokeWidth={2.5} className={styles.tick} />
        </span>
      </span>
      <label htmlFor={inputId} className={styles.text}>
        <span className={styles.label}>{label}</span>
        {hint && (
          <span id={hintId} className={styles.hint}>
            {hint}
          </span>
        )}
      </label>
    </div>
  );
}
