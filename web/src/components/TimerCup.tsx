import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Pause, Play, Plus, X } from "lucide-react";
import type { Timer } from "../api/types";
import { Button } from "./ui/Button";
import { IconButton } from "./ui/IconButton";
import styles from "./TimerCup.module.css";

// ---------------------------------------------------------------- clock helpers

/** Re-renders every `ms` while `active`; returns the local clock in epoch ms. */
export function useNow(active: boolean, ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [active, ms]);
  return now;
}

/** mm:ss, or h:mm:ss past an hour. Rounds up so the cook never sees 0:00 early. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

/** Spoken form for screen readers: "4 minutes 30 seconds". */
export function spokenDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h} ${h === 1 ? "hour" : "hours"}`);
  if (m) parts.push(`${m} ${m === 1 ? "minute" : "minutes"}`);
  if (sec || parts.length === 0) parts.push(`${sec} ${sec === 1 ? "second" : "seconds"}`);
  return parts.join(" ");
}

export interface TimerView {
  remainingS: number;
  /** 0..1 share of the cup still full. */
  fraction: number;
  text: string;
}

/**
 * Remaining time for one timer. `serverOffsetMs` is (server_now - Date.now()) measured when the
 * server last sent its clock, so server time is Date.now() + serverOffsetMs.
 */
export function useTimerView(timer: Timer, serverOffsetMs: number): TimerView {
  const running = timer.state === "running";
  const now = useNow(running);
  let remainingS: number;
  if (timer.state === "running" && timer.deadline != null) {
    remainingS = Math.max(0, (timer.deadline - (now + serverOffsetMs)) / 1000);
  } else if (timer.state === "fired" || timer.state === "cancelled") {
    remainingS = 0;
  } else {
    remainingS = Math.max(0, timer.remaining_s);
  }
  const fraction =
    timer.state === "fired" ? 1 : timer.duration_s > 0 ? Math.min(1, remainingS / timer.duration_s) : 0;
  return { remainingS, fraction, text: formatClock(remainingS) };
}

/** Timers worth showing: not cancelled, and not already acknowledged after firing. */
export function isVisibleTimer(t: Timer): boolean {
  return t.state !== "cancelled" && !(t.state === "fired" && t.acknowledged);
}

/** Fired first, then running by soonest deadline, then paused. */
export function sortTimers(timers: Timer[]): Timer[] {
  const rank = (t: Timer) => (t.state === "fired" ? 0 : t.state === "running" ? 1 : 2);
  return timers
    .filter(isVisibleTimer)
    .sort((a, b) => {
      const r = rank(a) - rank(b);
      if (r) return r;
      if (a.state === "running") return (a.deadline ?? Infinity) - (b.deadline ?? Infinity);
      if (a.state === "fired") return (a.fired_at ?? 0) - (b.fired_at ?? 0);
      return a.remaining_s - b.remaining_s;
    });
}

// ---------------------------------------------------------------- the ring

const R = 38;

/** The katori ring: a turmeric arc that drains clockwise from twelve o'clock. */
export function TimerRing({
  state,
  fraction,
  className,
}: {
  state: Timer["state"];
  fraction: number;
  className?: string;
}) {
  const f = Math.max(0, Math.min(1, fraction));
  return (
    <svg viewBox="0 0 100 100" className={[styles.ring, styles[`ring_${state}`], className].filter(Boolean).join(" ")} aria-hidden="true">
      <circle cx="50" cy="50" r="48" className={styles.rim} />
      <circle cx="50" cy="50" r={R} className={styles.track} />
      <circle
        cx="50"
        cy="50"
        r={R}
        className={styles.fill}
        pathLength={1}
        strokeDasharray={`${f} 1`}
        strokeDashoffset={-(1 - f)}
        transform="rotate(-90 50 50)"
      />
      <circle cx="50" cy="50" r="29" className={styles.mouth} />
    </svg>
  );
}

// ---------------------------------------------------------------- the cup

export interface TimerCupProps {
  timer: Timer;
  /** server_now - Date.now(), taken when the server last sent its clock. */
  serverOffsetMs: number;
  size?: "sm" | "md" | "lg";
  onPause?: (id: number) => void;
  onResume?: (id: number) => void;
  onExtend?: (id: number, seconds: number) => void;
  onCancel?: (id: number) => void;
  onAcknowledge?: (id: number) => void;
  className?: string;
}

function stateAnnouncement(t: Timer): string {
  switch (t.state) {
    case "fired":
      return `${t.name} timer is done.`;
    case "paused":
      return `${t.name} timer paused.`;
    case "running":
      return `${t.name} timer running.`;
    default:
      return `${t.name} timer cancelled.`;
  }
}

export function TimerCup({
  timer,
  serverOffsetMs,
  size = "md",
  onPause,
  onResume,
  onExtend,
  onCancel,
  onAcknowledge,
  className,
}: TimerCupProps) {
  const view = useTimerView(timer, serverOffsetMs);
  const { state } = timer;

  // Announce state changes only, never the ticking seconds. Skips the first render.
  const [announcement, setAnnouncement] = useState("");
  const prevState = useRef(state);
  useEffect(() => {
    if (prevState.current !== state) {
      prevState.current = state;
      setAnnouncement(stateAnnouncement(timer));
    }
  }, [state, timer]);

  const long = view.text.length > 5;
  const stateText =
    state === "fired"
      ? "done"
      : state === "paused"
        ? `paused with ${spokenDuration(view.remainingS)} left`
        : `${spokenDuration(view.remainingS)} left`;
  const showControls = size !== "sm";
  // Done is the primary action on a fired cup (64px); pause/extend/cancel stay 48px so a row fits under the cup.
  const doneSize = size === "lg" ? "lg" : "md";
  const btnSize = "md";
  const iconPx = 22;

  return (
    <div
      className={[styles.cup, styles[size], styles[state], className].filter(Boolean).join(" ")}
      role="group"
      aria-label={`${timer.name}, ${stateText}`}
    >
      <div className={styles.disc}>
        <TimerRing state={state} fraction={view.fraction} />
        <div className={styles.center}>
          {state === "paused" && <Pause size={size === "sm" ? 14 : 18} strokeWidth={1.75} aria-hidden="true" className={styles.pauseGlyph} />}
          <span role="timer" aria-label={timer.name} className={[styles.time, long && styles.long].filter(Boolean).join(" ")}>
            {state === "fired" ? "00:00" : view.text}
          </span>
        </div>
      </div>

      <p className={styles.name} title={timer.name}>
        {timer.name}
      </p>
      {state === "fired" && timer.missed && <p className={styles.missed}>Finished while you were away</p>}

      {state === "fired" ? (
        onAcknowledge && (
          <Button
            variant="primary"
            size={doneSize}
            className={styles.doneBtn}
            icon={<Check size={iconPx} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => onAcknowledge(timer.id)}
            aria-label={`Done, dismiss ${timer.name} timer`}
          >
            Done
          </Button>
        )
      ) : showControls && (onPause || onResume || onExtend || onCancel) ? (
        <div className={styles.controls}>
          {state === "running" && onPause && (
            <IconButton
              label={`Pause ${timer.name} timer`}
              size={btnSize}
              variant="secondary"
              icon={<Pause size={iconPx} strokeWidth={1.75} />}
              onClick={() => onPause(timer.id)}
            />
          )}
          {state === "paused" && onResume && (
            <IconButton
              label={`Resume ${timer.name} timer`}
              size={btnSize}
              variant="primary"
              icon={<Play size={iconPx} strokeWidth={1.75} />}
              onClick={() => onResume(timer.id)}
            />
          )}
          {onExtend && (
            <IconButton
              label={`Add one minute to ${timer.name} timer`}
              size={btnSize}
              variant="secondary"
              icon={
                <span className={styles.plusOne}>
                  <Plus size={iconPx - 8} strokeWidth={1.75} aria-hidden="true" />1
                </span>
              }
              onClick={() => onExtend(timer.id, 60)}
            />
          )}
          {onCancel && (
            <IconButton
              label={`Cancel ${timer.name} timer`}
              size={btnSize}
              variant="danger"
              icon={<X size={iconPx} strokeWidth={1.75} />}
              onClick={() => onCancel(timer.id)}
            />
          )}
        </div>
      ) : null}

      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------- the dock

export interface TimerDockProps {
  timers: Timer[];
  serverOffsetMs: number;
  onPause?: (id: number) => void;
  onResume?: (id: number) => void;
  onExtend?: (id: number, seconds: number) => void;
  onCancel?: (id: number) => void;
  onAcknowledge?: (id: number) => void;
  className?: string;
}

/** Several cups in a row. Fired cups and the soonest running cup are large; the rest are medium. */
export function TimerDock({ timers, serverOffsetMs, className, ...handlers }: TimerDockProps) {
  const list = sortTimers(timers);
  if (list.length === 0) return null;
  const firstRunning = list.findIndex((t) => t.state === "running");
  return (
    <ul className={[styles.dock, className].filter(Boolean).join(" ")} aria-label="Timers">
      {list.map((t, i) => (
        <li key={t.id} className={styles.dockItem}>
          <TimerCup
            timer={t}
            serverOffsetMs={serverOffsetMs}
            size={t.state === "fired" || i === firstRunning ? "lg" : "md"}
            {...handlers}
          />
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- the mini strip

export interface MiniTimersProps {
  timers: Timer[];
  serverOffsetMs: number;
  /** stack = rows with names (rail); inline = cups with time only (top bar). */
  layout?: "stack" | "inline";
  max?: number;
  showNames?: boolean;
  linkToCook?: boolean;
  onAcknowledge?: (id: number) => void;
  className?: string;
}

function MiniTimer({
  timer,
  serverOffsetMs,
  layout,
  onAcknowledge,
  showNames,
  linkToCook,
}: {
  timer: Timer;
  serverOffsetMs: number;
  layout: "stack" | "inline";
  onAcknowledge?: (id: number) => void;
  showNames: boolean;
  linkToCook: boolean;
}) {
  const view = useTimerView(timer, serverOffsetMs);
  const fired = timer.state === "fired";
  const body = (
    <>
      <TimerRing state={timer.state} fraction={view.fraction} className={styles.miniRing} />
      {showNames && <span className={styles.miniName}>{timer.name}</span>}
      <span className={styles.miniTime}>{fired ? "Done" : view.text}</span>
    </>
  );
  const label = `${timer.name}, ${fired ? "done" : timer.state === "paused" ? "paused, " + spokenDuration(view.remainingS) + " left" : spokenDuration(view.remainingS) + " left"}`;
  const cls = [styles.mini, styles[`mini_${timer.state}`], styles[`mini_${layout}`]].join(" ");
  if (fired && onAcknowledge) {
    return (
      <button type="button" className={cls} aria-label={`${label}. Dismiss`} onClick={() => onAcknowledge(timer.id)}>
        {body}
      </button>
    );
  }
  if (linkToCook && timer.cook_id != null) {
    return (
      <Link to={`/cook/${timer.cook_id}`} className={cls} aria-label={label}>
        {body}
      </Link>
    );
  }
  return (
    <div className={cls} role="group" aria-label={label}>
      {body}
    </div>
  );
}

/** A compact strip of timers for the shell. Cups link to their cook; fired ones dismiss on tap. */
export function MiniTimers({ timers, serverOffsetMs, layout = "stack", max = 4, onAcknowledge, className,
  showNames = layout === "stack", linkToCook = true }: MiniTimersProps) {
  const list = sortTimers(timers);
  if (list.length === 0) return null;
  const shown = list.slice(0, max);
  const extra = list.length - shown.length;
  return (
    <ul className={[styles.miniList, styles[`miniList_${layout}`], className].filter(Boolean).join(" ")} aria-label="Timers">
      {shown.map((t) => (
        <li key={t.id}>
          <MiniTimer timer={t} serverOffsetMs={serverOffsetMs} layout={layout} onAcknowledge={onAcknowledge}
            showNames={showNames} linkToCook={linkToCook} />
        </li>
      ))}
      {extra > 0 && <li className={styles.miniMore}>+{extra} more</li>}
    </ul>
  );
}
