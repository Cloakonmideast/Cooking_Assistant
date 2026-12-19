import { useNavigate } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, Clock, ListChecks, Play, RotateCcw, Volume2 } from "lucide-react";
import { Banner, Button, Checkbox, Chip } from "../ui";
import { IngredientsBlock } from "./IngredientsBlock";
import { changesForStep, minutesLabel } from "./cookModel";
import { useCook } from "./context";
import styles from "./Stages.module.css";

// ---------------------------------------------------------------- preview

export function PreviewStage() {
  const { cook, run } = useCook();
  return (
    <div className={styles.stage}>
      <p className={styles.source}>{cook.source.label}</p>
      <IngredientsBlock />
      <div className={styles.inline}>
        <Button
          icon={<Volume2 size={20} strokeWidth={1.75} aria-hidden="true" />}
          onClick={() => void run("read_recipe", { part: "ingredients" })}
        >
          Read ingredients aloud
        </Button>
        {cook.prep.length > 0 && (
          <Button
            icon={<ListChecks size={20} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => void run("start_prep")}
          >
            Walk me through prep
          </Button>
        )}
      </div>
      {cook.question && (
        <p className={styles.question} role="status">
          {cook.question}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- prep

export function PrepStage() {
  const { cook, run } = useCook();
  const job = cook.prep_index >= 0 ? cook.prep[cook.prep_index] : undefined;

  return (
    <div className={styles.stage}>
      {job ? (
        <section aria-labelledby="prep-now" className={styles.now}>
          <p id="prep-now" className={styles.nowLabel}>
            <span className={styles.activeBadge}>
              Prep {cook.prep_index + 1} of {cook.prep.length}
            </span>
          </p>
          <p className={styles.bigText}>{job.text}</p>
          {job.timer_minutes != null && (
            <p className={styles.meta}>
              <Clock size={20} strokeWidth={1.75} aria-hidden="true" /> {minutesLabel(job.timer_minutes)}
            </p>
          )}
        </section>
      ) : (
        <h2 className={styles.heading}>Prep</h2>
      )}

      <section aria-labelledby="prep-list" className={styles.prepList}>
        <h2 id="prep-list" className={styles.subheading}>
          Prep list
        </h2>
        {cook.prep_derived && <p className={styles.quiet}>Built from the notes in the ingredient list.</p>}
        <ul className={styles.plain}>
          {cook.prep.map((p, i) => (
            <li key={i} className={styles.prepItem} data-current={i === cook.prep_index ? "" : undefined}>
              <Checkbox
                label={p.text}
                hint={i === cook.prep_index ? "Doing now" : undefined}
                checked={p.done}
                onChange={(e) => void run("check_prep", { index: i, done: e.target.checked })}
              />
            </li>
          ))}
        </ul>
      </section>

      {cook.question && (
        <p className={styles.question} role="status">
          {cook.question}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- cooking

export function CookingStage() {
  const { cook, run } = useCook();
  const step = cook.steps[cook.step_index];

  if (!step) {
    return (
      <div className={styles.stage}>
        <p className={styles.bigText}>Ready when you are.</p>
      </div>
    );
  }
  const changes = changesForStep(cook, step);

  return (
    <div className={styles.stage}>
      <section aria-labelledby="step-now" className={styles.now}>
        <div className={styles.nowLabel}>
          <p id="step-now" className={styles.activeBadge}>
            Step {step.number} of {cook.steps.length}
          </p>
          {step.changed && <Chip>Changed</Chip>}
        </div>
        <p className={styles.stepText}>{step.text}</p>
        {changes.length > 0 && <p className={styles.changeNote}>{changes.map((c) => c.summary).join(". ")}</p>}
        {step.timer_minutes != null && (
          <div>
            <Button
              size="lg"
              icon={<Clock size={22} strokeWidth={1.75} aria-hidden="true" />}
              onClick={() => void run("start_step_timer")}
            >
              Start timer for {minutesLabel(step.timer_minutes)}
            </Button>
          </div>
        )}
        {cook.question && (
          <p className={styles.question} role="status">
            {cook.question}
          </p>
        )}
      </section>
      <p className="sr-only" role="status" aria-live="polite">
        Step {step.number} of {cook.steps.length}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- done

export function DoneStage() {
  const { cook, openModal } = useCook();
  const navigate = useNavigate();
  const changed = cook.changes.length > 0 || cook.modified;

  return (
    <div className={styles.stage}>
      <section aria-labelledby="done-heading" className={styles.doneCard}>
        <h2 id="done-heading" className={styles.doneTitle}>
          {cook.title} is done.
        </h2>
        <p>Enjoy it. Any timers still running stay on screen.</p>

        {cook.saved_recipe ? (
          <Banner
            tone="success"
            title="Your version is saved"
            action={<Button onClick={() => navigate(`/recipes/${cook.saved_recipe?.recipe_id}`)}>Open {cook.saved_recipe.title}</Button>}
          >
            It's in your recipe book. The original is unchanged.
          </Banner>
        ) : changed ? (
          <div className={styles.saveOffer}>
            <p>You changed this recipe while cooking:</p>
            <ul className={styles.changeList}>
              {cook.changes.map((c, i) => (
                <li key={i}>{c.summary}</li>
              ))}
            </ul>
            <div className={styles.inline}>
              <Button variant="primary" size="lg" onClick={() => openModal({ kind: "save" })}>
                Save as my recipe
              </Button>
              <Button variant="danger" onClick={() => openModal({ kind: "discard" })}>
                Discard changes
              </Button>
            </div>
          </div>
        ) : null}

        <div className={styles.inline}>
          <Button size="lg" onClick={() => navigate("/recipes")}>
            Back to recipes
          </Button>
          <Button variant="ghost" onClick={() => navigate("/")}>
            Home
          </Button>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- the bottom bar of controls

export function StageBar() {
  const { cook, run } = useCook();

  if (cook.stage === "done") return null;

  if (cook.stage === "preview") {
    return (
      <div className={styles.bar} role="group" aria-label="Start">
        <Button
          size="lg"
          variant="primary"
          icon={<Play size={22} strokeWidth={1.75} aria-hidden="true" />}
          onClick={() => void run("start_cooking")}
        >
          Start cooking
        </Button>
      </div>
    );
  }

  if (cook.stage === "prep") {
    const more = cook.prep_index >= 0 && cook.prep_index < cook.prep.length - 1;
    return (
      <div className={styles.bar} role="group" aria-label="Prep controls">
        {more && (
          <Button
            size="lg"
            variant="primary"
            className={styles.grow}
            iconRight={<ArrowRight size={22} strokeWidth={1.75} aria-hidden="true" />}
            onClick={() => void run("next_prep", undefined, { guard: true })}
          >
            Next prep
          </Button>
        )}
        <Button
          size="lg"
          variant={more ? "secondary" : "primary"}
          className={more ? undefined : styles.grow}
          icon={<Play size={22} strokeWidth={1.75} aria-hidden="true" className={styles.hideNarrow} />}
          onClick={() => void run("start_cooking")}
        >
          Start cooking
        </Button>
      </div>
    );
  }

  const last = cook.step_index >= cook.steps.length - 1;
  return (
    <div className={styles.cookBar} role="group" aria-label="Step controls">
      <Button
        size="lg"
        icon={<ArrowLeft size={24} strokeWidth={1.75} aria-hidden="true" className={styles.hideNarrow} />}
        disabled={cook.step_index <= 0}
        onClick={() => void run("previous_step", undefined, { guard: true })}
      >
        Back
      </Button>
      <Button
        size="lg"
        icon={<RotateCcw size={22} strokeWidth={1.75} aria-hidden="true" className={styles.hideNarrow} />}
        onClick={() => void run("repeat_step", undefined, { guard: true })}
      >
        Repeat
      </Button>
      <Button
        size="lg"
        variant="primary"
        icon={last ? <Check size={24} strokeWidth={1.75} aria-hidden="true" /> : undefined}
        iconRight={last ? undefined : <ArrowRight size={24} strokeWidth={1.75} aria-hidden="true" />}
        onClick={() => void run("next_step", undefined, { guard: true })}
      >
        {last ? "Finish" : "Next"}
      </Button>
    </div>
  );
}
