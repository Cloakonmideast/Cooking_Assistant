import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BookOpen, ChevronRight, MessageCircleQuestion, Refrigerator, ShoppingBasket, type LucideIcon } from "lucide-react";
import {
  ApiError,
  ackTimers,
  cancelTimer,
  createCook,
  extendTimer,
  getActiveCook,
  listCooks,
  listTimers,
  openCook,
  pauseTimer,
  resumeTimer,
} from "../api/client";
import type { CookState, CookSummary, Timer } from "../api/types";
import { useAsync } from "../api/useAsync";
import { useAuth } from "../auth";
import { TimerDock } from "../components/TimerCup";
import { VoiceBar } from "../components/cook/VoiceBar";
import { Banner, Button, Field, Input, SkeletonLines, Skeleton } from "../components/ui";
import { useKitchen, useKitchenFocus } from "../kitchen";
import { useShellTimers } from "../layout/ShellTimersSlot";
import styles from "./Home.module.css";

/** Timers from the REST endpoint, used until the kitchen layer provides live ones. */
function useFallbackTimers(enabled: boolean) {
  const [timers, setTimers] = useState<Timer[]>([]);
  const [offset, setOffset] = useState(0);

  const load = useCallback(async () => {
    try {
      const r = await listTimers();
      setOffset(r.server_now - Date.now());
      setTimers(r.timers);
    } catch {
      /* the page still works without the strip */
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void load();
    const id = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(id);
  }, [enabled, load]);

  const run = useCallback(
    (fn: () => Promise<unknown>) => async () => {
      try {
        await fn();
      } finally {
        await load();
      }
    },
    [load],
  );

  return {
    timers,
    offset,
    onPause: (id: number) => void run(() => pauseTimer(id))(),
    onResume: (id: number) => void run(() => resumeTimer(id))(),
    onExtend: (id: number, s: number) => void run(() => extendTimer(id, s))(),
    onCancel: (id: number) => void run(() => cancelTimer(id))(),
    onAcknowledge: (id: number) => void run(() => ackTimers([id]))(),
  };
}

function describeCook(c: CookState): string {
  if (c.stage === "done" || c.status === "finished") return "Finished. Open it to see what you made.";
  if (c.stage === "preview") return `Ready to start. ${c.ingredient_lines.length} ingredients to check.`;
  if (c.stage === "prep") return "Getting the ingredients ready.";
  const step = c.steps[c.step_index];
  return step ? `Step ${step.number} of ${c.steps.length}: ${step.text}` : "Cooking.";
}

function describeSummary(c: CookSummary): string {
  if (c.stage === "done") return "Finished";
  if (c.stage === "preview") return "Ready to start";
  if (c.stage === "prep") return "Getting ingredients ready";
  return `Step ${Math.max(1, c.step_index + 1)} of ${c.total_steps}`;
}

const SHORTCUTS: { to: string; label: string; text: string; icon: LucideIcon }[] = [
  { to: "/recipes", label: "Recipe book", text: "Your saved recipes, imports and drafts", icon: BookOpen },
  { to: "/pantry", label: "Pantry", text: "What you can cook with what you have", icon: Refrigerator },
  { to: "/shopping", label: "Shopping list", text: "What to buy, by recipe", icon: ShoppingBasket },
  { to: "/ask", label: "Ask your recipes", text: "Search and ask questions about what you've saved", icon: MessageCircleQuestion },
];

export default function Home() {
  const navigate = useNavigate();
  useKitchenFocus("home");
  const { user } = useAuth();
  const slot = useShellTimers();
  const fallback = useFallbackTimers(!slot.live);

  const activeQ = useAsync(() => getActiveCook(), []);
  const cooksQ = useAsync(() => listCooks(), []);

  const [dish, setDish] = useState("");
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [resumingId, setResumingId] = useState<number | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function writeRecipe(e: FormEvent) {
    e.preventDefault();
    const name = dish.trim();
    if (!name) {
      setWriteError("Type a dish first, like \"jeera rice\" or \"dal for four\".");
      return;
    }
    setWriteError(null);
    setWriting(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const cook = await createCook({ generate: { dish: name } }, ctrl.signal);
      navigate(`/cook/${cook.id}`);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setWriting(false);
        return;
      }
      setWriting(false);
      setWriteError(err instanceof ApiError ? err.detail : "Couldn't write that recipe. Try again.");
    }
  }

  async function resume(c: CookSummary) {
    setResumingId(c.id);
    setResumeError(null);
    try {
      await openCook(c.id);
      navigate(`/cook/${c.id}`);
    } catch (err) {
      setResumingId(null);
      setResumeError(err instanceof ApiError ? err.detail : "Couldn't open that cook. Try again.");
    }
  }

  // The kitchen's live copy of the active cook is fresher than the one loaded once from REST.
  const liveCook = useKitchen((s) => s.cook);
  const active = liveCook && liveCook.status === "active" ? liveCook : (activeQ.data?.cook ?? null);
  const others = (cooksQ.data?.cooks ?? []).filter((c) => c.id !== active?.id && c.stage !== "done").slice(0, 3);
  const loadingCooks = activeQ.loading || cooksQ.loading;

  const timers = slot.live ? slot.timers : fallback.timers;
  const offset = slot.live ? slot.serverOffsetMs : fallback.offset;
  const handlers = slot.live
    ? { onPause: slot.onPause, onResume: slot.onResume, onExtend: slot.onExtend, onCancel: slot.onCancel, onAcknowledge: slot.onAcknowledge }
    : fallback;
  const hasTimers = timers.some((t) => t.state !== "cancelled" && !(t.state === "fired" && t.acknowledged));

  const first = user?.display_name?.trim().split(/\s+/)[0];

  return (
    <div className={[styles.page, hasTimers && styles.withTimers].filter(Boolean).join(" ")}>
      {hasTimers && (
        <section className={styles.timers} aria-labelledby="home-timers">
          <h2 id="home-timers">Timers</h2>
          <TimerDock
            timers={timers}
            serverOffsetMs={offset}
            onPause={handlers.onPause}
            onResume={handlers.onResume}
            onExtend={handlers.onExtend}
            onCancel={handlers.onCancel}
            onAcknowledge={handlers.onAcknowledge}
          />
        </section>
      )}

      <div className={styles.main}>
        <h1 className={styles.title}>{first ? `What are we cooking, ${first}?` : "What are we cooking?"}</h1>

        <section className={styles.assistant} aria-label="Chef, the cooking assistant">
          <VoiceBar example="Find me a recipe for jeera rice" listeningHint="Ask for a recipe, an ingredient, or a timer." />
        </section>

        {(loadingCooks || active || others.length > 0 || activeQ.error) && (
          <section className={styles.section} aria-labelledby="home-continue">
            <h2 id="home-continue">Carry on cooking</h2>
            {loadingCooks ? (
              <div role="status" aria-label="Loading your cooks" className={styles.skeletonRow}>
                <Skeleton height={20} width="50%" />
                <SkeletonLines lines={2} />
              </div>
            ) : activeQ.error ? (
              <Banner tone="danger" title="Couldn't load your current cook." action={<Button onClick={() => { activeQ.reload(); cooksQ.reload(); }}>Try again</Button>}>
                {activeQ.error.detail}
              </Banner>
            ) : (
              <>
                {resumeError && <Banner tone="danger">{resumeError}</Banner>}
                {active && (
                  <div className={styles.current}>
                    <div className={styles.currentText}>
                      <h3>{active.title}</h3>
                      <p className={styles.stepText}>{describeCook(active)}</p>
                    </div>
                    <Button variant="primary" size="lg" onClick={() => navigate(`/cook/${active.id}`)} aria-label={`Carry on cooking ${active.title}`}>
                      Carry on
                    </Button>
                  </div>
                )}
                {others.length > 0 && (
                  <ul className={styles.recent} aria-label="Other cooks you started">
                    {others.map((c) => (
                      <li key={c.id}>
                        <div>
                          <p className={styles.recentTitle}>{c.title}</p>
                          <p className={styles.muted}>{describeSummary(c)}</p>
                        </div>
                        <Button loading={resumingId === c.id} disabled={resumingId !== null && resumingId !== c.id} onClick={() => void resume(c)} aria-label={`Resume ${c.title}`}>
                          Resume
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        )}

        <section className={styles.section} aria-labelledby="home-new">
          <h2 id="home-new">Start something new</h2>
          <form className={styles.newForm} onSubmit={writeRecipe} noValidate>
            <Field label="What do you want to cook?" error={writeError}>
              <Input
                value={dish}
                onChange={(e) => {
                  setDish(e.target.value);
                  if (writeError) setWriteError(null);
                }}
                placeholder="jeera rice for four"
                disabled={writing}
                enterKeyHint="go"
                autoComplete="off"
              />
            </Field>
            <div className={styles.newActions}>
              <Button type="submit" variant="primary" size="lg" loading={writing}>
                {writing ? "Writing a recipe…" : "Write a recipe"}
              </Button>
              {writing && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    abortRef.current?.abort();
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
            {writing && (
              <div role="status" className={styles.writing}>
                <p>Writing a recipe for {dish.trim()}. This can take a few seconds.</p>
                <SkeletonLines lines={3} />
              </div>
            )}
          </form>
          <p className={styles.muted}>
            Or start from <Link to="/recipes">your recipe book</Link>.
          </p>
        </section>

        <section className={styles.section} aria-labelledby="home-go">
          <h2 id="home-go">Go to</h2>
          <ul className={styles.shortcuts}>
            {SHORTCUTS.map((s) => {
              const Icon = s.icon;
              return (
                <li key={s.to}>
                  <Link to={s.to} className={styles.shortcut}>
                    <Icon size={24} strokeWidth={1.75} aria-hidden="true" />
                    <span className={styles.shortcutText}>
                      <span className={styles.shortcutLabel}>{s.label}</span>
                      <span className={styles.muted}>{s.text}</span>
                    </span>
                    <ChevronRight size={22} strokeWidth={1.75} aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
