import type { InputHTMLAttributes, ReactNode, Ref } from "react";
import { useFieldContext } from "./Field";
import styles from "./Input.module.css";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  invalid?: boolean;
  /** Icon shown inside the field, before the text. */
  leading?: ReactNode;
  /** Element shown inside the field, after the text (e.g. a show-password button). */
  trailing?: ReactNode;
  ref?: Ref<HTMLInputElement>;
}

export function Input({ invalid, leading, trailing, className, ref, ...rest }: InputProps) {
  const field = useFieldContext();
  const isInvalid = invalid ?? field?.invalid ?? false;
  return (
    <div
      className={[styles.wrap, isInvalid && styles.invalid, rest.disabled && styles.disabled, className]
        .filter(Boolean)
        .join(" ")}
    >
      {leading && <span className={styles.adorn}>{leading}</span>}
      <input
        id={field?.id}
        aria-describedby={field?.describedBy}
        required={field?.required}
        {...rest}
        ref={ref}
        aria-invalid={isInvalid || undefined}
        className={styles.input}
      />
      {trailing && <span className={styles.adornEnd}>{trailing}</span>}
    </div>
  );
}
