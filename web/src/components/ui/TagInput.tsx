import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Plus, X } from "lucide-react";
import { useFieldContext } from "./Field";
import styles from "./TagInput.module.css";

export interface TagInputProps {
  value: string[];
  onChange: (tags: string[]) => void;
  /** Quick-add suggestions, shown as buttons under the field. */
  suggestions?: string[];
  placeholder?: string;
  /** Used in button labels: "Add {noun}", e.g. "allergy". */
  noun?: string;
  disabled?: boolean;
  id?: string;
  maxTags?: number;
}

function norm(s: string) {
  return s.trim().replace(/\s+/g, " ");
}

export function TagInput({
  value,
  onChange,
  suggestions = [],
  placeholder = "Type and press Enter",
  noun = "item",
  disabled,
  id,
  maxTags = 40,
}: TagInputProps) {
  const field = useFieldContext();
  const auto = useId();
  const inputId = id ?? field?.id ?? auto;
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const has = (t: string) => value.some((v) => v.toLowerCase() === t.toLowerCase());

  function add(raw: string) {
    const parts = raw.split(",").map(norm).filter(Boolean);
    const next = [...value];
    for (const p of parts) {
      if (next.length >= maxTags) break;
      if (!next.some((v) => v.toLowerCase() === p.toLowerCase())) next.push(p);
    }
    if (next.length !== value.length) {
      onChange(next);
      setStatus(`Added ${parts.join(", ")}`);
    }
    setDraft("");
  }
  function remove(tag: string) {
    onChange(value.filter((v) => v !== tag));
    setStatus(`Removed ${tag}`);
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      if (draft.trim()) add(draft);
    } else if (e.key === "Backspace" && !draft && value.length) {
      remove(value[value.length - 1]);
    }
  }

  const q = draft.trim().toLowerCase();
  const shown = suggestions.filter((s) => !has(s) && (!q || s.toLowerCase().includes(q))).slice(0, 6);

  return (
    <div className={styles.root} ref={rootRef}>
      {value.length > 0 && (
        <ul className={styles.tags} aria-label="Added">
          {value.map((t) => (
            <li key={t} className={styles.tag}>
              <span>{t}</span>
              <button
                type="button"
                className={styles.remove}
                onClick={() => remove(t)}
                disabled={disabled}
                aria-label={`Remove ${t}`}
              >
                <X size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.entry}>
        <input
          id={inputId}
          className={styles.input}
          value={draft}
          disabled={disabled}
          placeholder={placeholder}
          autoComplete="off"
          aria-describedby={field?.describedBy}
          aria-invalid={field?.invalid || undefined}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={(e) => {
            // Keep half-typed text when the cook taps away, but not when they tap a suggestion or Add.
            const next = e.relatedTarget as Node | null;
            if (next && rootRef.current?.contains(next)) return;
            if (draft.trim()) add(draft);
          }}
        />
        <button
          type="button"
          className={styles.add}
          disabled={disabled || !draft.trim()}
          onClick={() => add(draft)}
          aria-label={`Add ${noun}`}
        >
          <Plus size={20} strokeWidth={1.75} aria-hidden="true" />
          <span>Add</span>
        </button>
      </div>
      {shown.length > 0 && (
        <ul className={styles.suggestions} aria-label={`Suggested ${noun}s`}>
          {shown.map((s) => (
            <li key={s}>
              <button type="button" className={styles.suggest} disabled={disabled} onClick={() => add(s)}>
                <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </div>
  );
}
