import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import styles from "./IconButton.module.css";

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Required: names the action for screen readers and the tooltip. */
  label: string;
  icon: ReactNode;
  variant?: "plain" | "secondary" | "primary" | "danger";
  /** md = 48px, lg = 64px. */
  size?: "md" | "lg";
  /** Toggle state (aria-pressed); omit for plain actions. */
  pressed?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({
  label,
  icon,
  variant = "plain",
  size = "md",
  pressed,
  className,
  type = "button",
  ref,
  ...rest
}: IconButtonProps) {
  const cls = [styles.btn, styles[variant], styles[size], className].filter(Boolean).join(" ");
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={cls}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
    >
      {icon}
    </button>
  );
}
