import type { ReactNode } from "react";
import { Link, type LinkProps } from "react-router-dom";
import btn from "../ui/Button.module.css";

export interface LinkButtonProps extends Omit<LinkProps, "className"> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "lg";
  icon?: ReactNode;
  className?: string;
}

/** A router link drawn like a Button, for actions that are really navigation. */
export function LinkButton({ variant = "secondary", size = "md", icon, className, children, ...rest }: LinkButtonProps) {
  const cls = [btn.button, btn[variant], btn[size], className].filter(Boolean).join(" ");
  return (
    <Link {...rest} className={cls}>
      {icon}
      <span className={btn.label}>{children}</span>
    </Link>
  );
}
