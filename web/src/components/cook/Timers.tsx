import { useEffect, useState, type FormEvent } from "react";
import { Check, Plus } from "lucide-react";
import { TimerDock, isVisibleTimer } from "../TimerCup";
import { Button, Dialog, Field, Input } from "../ui";
import { shallowEqual, useKitchen } from "../../kitchen";
import { useCook } from "./context";
import type { TimerHandlers } from "./timerHandlers";
import styles from "./Timers.module.css";

/** Timers that just finished: loud, chilli, one big Done each. */
export function FiredAlerts({ handlers }: { handlers: TimerHandlers }) {
  const fired = useKitchen((s) => s.firedQueue);
  if (fired.length === 0) return null;
  return (
    <section className={styles.alerts} aria-label="Timers that are done" role="alert">
      <ul className={styles.alertList}>
        {fired.map(({ timer, missed }) => (
          <li key={timer.id} className={styles.alert}>
            <div className={styles.alertText}>
              <p className={styles.alertTitle}>{timer.name} is done</p>
              {missed && <p className={styles.alertSub}>Finished while you were away</p>}
            </div>
            <Button
              size="lg"
              className={styles.doneBtn}
              icon={<Check size={24} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => handlers.onAcknowledge(timer.id)}
              aria-label={`Done, dismiss ${timer.name} timer`}
            >
              Done
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The katori dock plus a "+ Timer" button. Fired timers already in the alert strip are not repeated. */
export function TimersSection({ handlers, always }: { handlers: TimerHandlers; always?: boolean }) {
  const { openModal } = useCook();
  const { timers, offset, queued } = useKitchen(
    (s) => ({ timers: s.timers, offset: s.serverOffsetMs, queued: s.firedQueue }),
    shallowEqual,
  );
  const shown = timers.filter((t) => !(t.state === "fired" && queued.some((q) => q.timer.id === t.id)));
  const any = shown.some(isVisibleTimer);
  if (!any && !always) return null;

  return (
    <section className={styles.section} aria-labelledby="timers-heading">
      <div className={styles.head}>
        <h2 id="timers-heading" className={styles.heading}>
          Timers
        </h2>
        <Button icon={<Plus size={20} strokeWidth={1.75} aria-hidden="true" />} onClick={() => openModal({ kind: "timer" })}>
          Timer
        </Button>
      </div>
      {any ? (
        <TimerDock timers={shown} serverOffsetMs={offset} {...handlers} />
      ) : (
        <p className={styles.quiet}>No timers running. Say "set a timer for ten minutes", or tap Timer.</p>
      )}
    </section>
  );
}

export function TimerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { run } = useCook();
  const [name, setName] = useState("");
  const [minutes, setMinutes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName("");
      setMinutes("");
      setError(null);
      setBusy(false);
    }
  }, [open]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    const m = Number(minutes.replace(",", "."));
    if (!minutes.trim() || !Number.isFinite(m) || m <= 0) return setError("Type how many minutes, like 10.");
    if (m > 600) return setError("That's more than ten hours. Try a shorter time.");
    setBusy(true);
    setError(null);
    const r = await run("timer_start", { name: name.trim() || "Timer", seconds: Math.round(m * 60) }, { interrupt: false, quiet: true });
    setBusy(false);
    if (r.ok) onClose();
    else setError(r.message ?? "That didn't work. Try again.");
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Start a timer"
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="timer-form" variant="primary" loading={busy}>
            Start timer
          </Button>
        </>
      }
    >
      <form id="timer-form" onSubmit={(e) => void submit(e)} noValidate className={styles.form}>
        <Field label="Name" hint="Rice, dal, tadka. Optional.">
          <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Minutes" error={error}>
          <Input value={minutes} onChange={(e) => setMinutes(e.target.value)} inputMode="decimal" autoComplete="off" placeholder="10" enterKeyHint="done" />
        </Field>
      </form>
    </Dialog>
  );
}
