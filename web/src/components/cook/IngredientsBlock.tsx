import { useEffect, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { Button, Checkbox, IconButton } from "../ui";
import { ingredientLine } from "./cookModel";
import { useCook } from "./context";
import { ServingsStepper } from "./ServingsStepper";
import styles from "./Panels.module.css";

/** The ingredient checklist at the current servings, with per-ingredient changes and "Add ingredient". */
export function IngredientsBlock({ heading = true }: { heading?: boolean }) {
  const { cook, run, wide, openModal } = useCook();
  const [optimistic, setOptimistic] = useState<Record<number, boolean>>({});

  // A fresh cook state from the kitchen is the truth again.
  useEffect(() => {
    setOptimistic({});
  }, [cook.rev]);

  const checked = (i: number) => optimistic[i] ?? cook.ingredients_checked.includes(i);
  const total = cook.ingredients.length;
  const done = cook.ingredients.reduce((n, _, i) => n + (checked(i) ? 1 : 0), 0);

  async function toggle(index: number, value: boolean) {
    setOptimistic((o) => ({ ...o, [index]: value }));
    const r = await run("check_ingredient", { index, done: value });
    if (!r.ok) {
      setOptimistic((o) => {
        const { [index]: _gone, ...rest } = o;
        return rest;
      });
    }
  }

  return (
    <section className={styles.block} aria-labelledby="ingredients-heading">
      <div className={styles.blockHead}>
        {heading ? (
          <h2 id="ingredients-heading" className={styles.heading}>
            Ingredients
          </h2>
        ) : (
          <h2 id="ingredients-heading" className="sr-only">
            Ingredients
          </h2>
        )}
        <p className={styles.count} aria-live="polite">
          {done} of {total} checked
        </p>
      </div>

      {!wide && (
        <div className={styles.servings}>
          <ServingsStepper />
          {cook.servings !== cook.original_servings && (
            <p className={styles.quiet}>Written for {cook.original_servings}. Amounts below are for {cook.servings}.</p>
          )}
        </div>
      )}

      <ul className={styles.list}>
        {cook.ingredients.map((ing, i) => {
          const line = ingredientLine(cook, i);
          return (
            <li key={`${i}-${ing.name}`} className={styles.item}>
              <Checkbox
                className={styles.check}
                label={<span className={styles.line}>{line}</span>}
                checked={checked(i)}
                onChange={(e) => void toggle(i, e.target.checked)}
              />
              <IconButton
                label={`Change ${ing.name}`}
                icon={<Pencil size={20} strokeWidth={1.75} />}
                onClick={() => openModal({ kind: "ingredient", index: i })}
              />
            </li>
          );
        })}
      </ul>

      <Button icon={<Plus size={20} strokeWidth={1.75} aria-hidden="true" />} onClick={() => openModal({ kind: "add-ingredient" })}>
        Add ingredient
      </Button>
    </section>
  );
}
