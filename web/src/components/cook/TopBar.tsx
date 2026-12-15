import { Link } from "react-router-dom";
import { ArrowLeft, Mic, WifiOff } from "lucide-react";
import type { CookState, Stage } from "../../api/types";
import { shallowEqual, useKitchen } from "../../kitchen";
import { STAGE_LABEL } from "./cookModel";
import { useCook } from "./context";
import { ServingsStepper } from "./ServingsStepper";
import styles from "./TopBar.module.css";

function stages(cook: CookState): Stage[] {
  return cook.prep.length > 0 || cook.stage === "prep" ? ["preview", "prep", "cooking"] : ["preview", "cooking"];
}

export function TopBar() {
  const { cook, wide } = useCook();
  const { mic, status } = useKitchen((s) => ({ mic: s.mic, status: s.status }), shallowEqual);
  const list = stages(cook);
  const current = cook.stage === "done" ? "cooking" : cook.stage;

  return (
    <header className={styles.bar}>
      <Link to="/" className={styles.back} aria-label="Back to home">
        <ArrowLeft size={24} strokeWidth={1.75} aria-hidden="true" />
      </Link>

      <div className={styles.titleBlock}>
        <h1 className={styles.title}>{cook.title}</h1>
        {wide ? (
          <ol className={styles.stages} aria-label="Stage">
            {list.map((s) => (
              <li
                key={s}
                className={styles.stage}
                aria-current={cook.stage !== "done" && s === current ? "step" : undefined}
                data-current={cook.stage !== "done" && s === current ? "" : undefined}
                data-past={cook.stage === "done" || list.indexOf(s) < list.indexOf(current) ? "" : undefined}
              >
                {STAGE_LABEL[s]}
              </li>
            ))}
            {cook.stage === "done" && <li className={styles.stage} aria-current="step" data-current="">Done</li>}
          </ol>
        ) : (
          <p className={styles.stageText}>
            {STAGE_LABEL[cook.stage]}
            {cook.stage === "cooking" && cook.step_index >= 0 ? `, step ${cook.step_index + 1} of ${cook.steps.length}` : ""}
          </p>
        )}
      </div>

      {wide && <ServingsStepper />}

      <div className={styles.state}>
        {status !== "open" && (
          <span className={styles.pill} role="status">
            <WifiOff size={18} strokeWidth={1.75} aria-hidden="true" />
            {status === "offline" ? "Offline" : "Reconnecting"}
          </span>
        )}
        {mic === "on" && (
          <span className={styles.pillOn} role="status">
            <Mic size={18} strokeWidth={1.75} aria-hidden="true" />
            Listening
          </span>
        )}
      </div>
    </header>
  );
}
