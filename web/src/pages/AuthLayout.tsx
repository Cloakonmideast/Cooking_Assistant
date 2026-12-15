import type { ReactNode } from "react";
import { useAuth } from "../auth";
import { Banner, Button } from "../components/ui";
import { UNREACHABLE_MESSAGE } from "../api/client";
import styles from "./AuthLayout.module.css";

function Mark() {
  return (
    <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
      <circle cx="16" cy="16" r="14" fill="var(--steel-0)" stroke="var(--steel-600)" strokeWidth="1.5" />
      <circle cx="16" cy="16" r="9" fill="none" stroke="var(--steel-200)" strokeWidth="5" />
      <circle cx="16" cy="16" r="9" fill="none" stroke="var(--turmeric-400)" strokeWidth="5" pathLength="1" strokeDasharray="0.7 1" transform="rotate(-90 16 16)" />
    </svg>
  );
}

/** Calm, centred shell for sign-in and sign-up: the app name, one form, nothing else. */
export function AuthLayout({ title, children, footer }: { title: string; children: ReactNode; footer: ReactNode }) {
  const { status, refresh } = useAuth();
  return (
    <main className={styles.page}>
      <div className={styles.column}>
        <div className={styles.brand}>
          <Mark />
          <span>Cooking Assistant</span>
        </div>
        {status === "unreachable" && (
          <Banner
            tone="danger"
            title={UNREACHABLE_MESSAGE}
            action={
              <Button size="md" onClick={() => void refresh()}>
                Try again
              </Button>
            }
          >
            It runs on your computer. Start it, then try again.
          </Banner>
        )}
        <h1 className={styles.title}>{title}</h1>
        {children}
        <p className={styles.footer}>{footer}</p>
      </div>
    </main>
  );
}
