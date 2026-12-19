import type { Ref, TextareaHTMLAttributes } from "react";
import { useFieldContext } from "./Field";
import styles from "./Textarea.module.css";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ invalid, className, rows = 4, ref, ...rest }: TextareaProps) {
  const field = useFieldContext();
  const isInvalid = invalid ?? field?.invalid ?? false;
  return (
    <textarea
      id={field?.id}
      aria-describedby={field?.describedBy}
      required={field?.required}
      rows={rows}
      {...rest}
      ref={ref}
      aria-invalid={isInvalid || undefined}
      className={[styles.textarea, isInvalid && styles.invalid, className].filter(Boolean).join(" ")}
    />
  );
}
