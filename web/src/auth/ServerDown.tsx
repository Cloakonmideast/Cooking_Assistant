import { useState } from "react";
import { ServerOff } from "lucide-react";
import { useAuth } from "./AuthProvider";
import { Button } from "../components/ui";
import { UNREACHABLE_MESSAGE } from "../api/client";
import styles from "./ServerDown.module.css";

/** Shown by the guards when /api/auth/me gets no answer. Intentional, not a blank page. */
export function ServerDown() {
  const { refresh } = useAuth();
  const [busy, setBusy] = useState(false);
  return (
    <main className={styles.page}>
      <div className={styles.panel}>
        <ServerOff size={32} strokeWidth={1.75} aria-hidden="true" className={styles.icon} />
        <h1>{UNREACHABLE_MESSAGE}</h1>
        <p>
          Cooking Assistant runs on your computer. Start it, then try again. Timers and cooks you already started are
          kept.
        </p>
        <Button
          variant="primary"
          loading={busy}
          onClick={async () => {
            setBusy(true);
            await refresh();
            setBusy(false);
          }}
        >
          Try again
        </Button>
      </div>
    </main>
  );
}
