import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, OctagonAlert, X } from "lucide-react";
import styles from "./Banner.module.css";

export interface BannerProps {
  tone?: "info" | "success" | "warning" | "danger";
  title?: string;
  children?: ReactNode;
  /** A button or link that fixes the problem. */
  action?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}

const ICONS = { info: Info, success: CheckCircle2, warning: AlertTriangle, danger: OctagonAlert };

/** An inline message. Warnings about food safety use tone="danger" and are never dismissible. */
export function Banner({ tone = "info", title, children, action, onDismiss, className }: BannerProps) {
  const Icon = ICONS[tone];
  return (
    <div
      className={[styles.banner, styles[tone], className].filter(Boolean).join(" ")}
      role={tone === "danger" ? "alert" : "status"}
    >
      <Icon size={22} strokeWidth={1.75} aria-hidden="true" className={styles.icon} />
      <div className={styles.text}>
        {title && <p className={styles.title}>{title}</p>}
        {children && <div className={styles.body}>{children}</div>}
        {action && <div className={styles.action}>{action}</div>}
      </div>
      {onDismiss && (
        <button type="button" className={styles.close} onClick={onDismiss} aria-label="Dismiss message">
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
