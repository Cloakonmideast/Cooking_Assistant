import type { ReactNode } from "react";
import styles from "./Chip.module.css";

export interface ChipProps {
  tone?: "neutral" | "turmeric" | "chilli" | "cardamom";
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** A small static label (a state, a source, a count). For removable tags see TagInput. */
export function Chip({ tone = "neutral", icon, children, className }: ChipProps) {
  return (
    <span className={[styles.chip, styles[tone], className].filter(Boolean).join(" ")}>
      {icon}
      {children}
    </span>
  );
}
