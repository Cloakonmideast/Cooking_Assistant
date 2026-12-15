import { useEffect, useState, type FormEvent } from "react";
import { Banner, Button, Dialog, Field, Input, Tabs, TabPanel } from "../ui";
import { useCook } from "./context";
import { ingredientLine } from "./cookModel";
import styles from "./Panels.module.css";

type Mode = "amount" | "swap" | "remove";

function parseAmount(text: string): { value: number | null; bad: boolean } {
  const t = text.trim();
  if (!t) return { value: null, bad: false };
  const frac = t.match(/^(\d+)\s*\/\s*(\d+)$/);
  const n = frac ? Number(frac[1]) / Number(frac[2]) : Number(t.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0) return { value: null, bad: true };
  return { value: Math.round(n * 1000) / 1000, bad: false };
}

/** Change one ingredient: its amount, a swap, or take it out. The original recipe is never touched. */
export function IngredientDialog({ index, onClose }: { index: number | null; onClose: () => void }) {
  const { cook, run } = useCook();
  const open = index !== null;
  const ing = index !== null ? cook.ingredients[index] : undefined;

  const [mode, setMode] = useState<Mode>("amount");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("");
  const [name, setName] = useState("");
  const [replacement, setReplacement] = useState("");
  const [swapQty, setSwapQty] = useState("");
  const [swapUnit, setSwapUnit] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !ing) return;
    setMode("amount");
    setQty(ing.quantity == null ? "" : String(ing.quantity));
    setUnit(ing.unit ?? "");
    setName(ing.name);
    setReplacement("");
    setSwapQty("");
    setSwapUnit("");
    setError(null);
    setBusy(false);
    // Reset only when it opens for an ingredient, not on every cook update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, index]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (index === null || !ing || busy) return;
    setError(null);
    let name_: "edit_ingredient" | "swap_ingredient" | "remove_ingredient";
    let args: Record<string, unknown>;

    if (mode === "amount") {
      const q = parseAmount(qty);
      if (q.bad) return setError("Type the amount as a number, like 2 or 1/2.");
      args = { index };
      if (q.value !== null && q.value !== ing.quantity) args.quantity = q.value;
      if (unit.trim() !== (ing.unit ?? "")) args.unit = unit.trim();
      if (name.trim() && name.trim() !== ing.name) args.name = name.trim();
      if (Object.keys(args).length === 1) return setError("Nothing is different yet. Change the amount, unit or name.");
      name_ = "edit_ingredient";
    } else if (mode === "swap") {
      if (!replacement.trim()) return setError(`Type what to use instead of ${ing.name}.`);
      const q = parseAmount(swapQty);
      if (q.bad) return setError("Type the amount as a number, like 2 or 1/2.");
      args = { index, replacement: replacement.trim() };
      if (q.value !== null) args.quantity = q.value;
      if (swapUnit.trim()) args.unit = swapUnit.trim();
      name_ = "swap_ingredient";
    } else {
      args = { index };
      name_ = "remove_ingredient";
    }

    setBusy(true);
    const r = await run(name_, args, { quiet: true });
    setBusy(false);
    if (r.ok) onClose();
    else setError(r.message ?? "That didn't work. Try again.");
  }

  const label = ing ? ingredientLine(cook, index ?? 0) : "";
  const writtenFor = cook.servings !== cook.original_servings ? ` (for ${cook.original_servings} servings)` : "";

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={ing ? `Change ${ing.name}` : "Change ingredient"}
      description={ing ? `Now: ${label}. This changes your copy for this cook. The saved recipe stays as it is.` : undefined}
      tone={mode === "remove" ? "danger" : "default"}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="ingredient-form"
            variant={mode === "remove" ? "danger" : "primary"}
            loading={busy}
          >
            {mode === "remove" ? "Remove it" : mode === "swap" ? "Swap it" : "Save amount"}
          </Button>
        </>
      }
    >
      {ing && (
        <form id="ingredient-form" onSubmit={(e) => void submit(e)} noValidate className={styles.formStack}>
          <Tabs
            tabs={[
              { id: "amount", label: "Amount" },
              { id: "swap", label: "Swap" },
              { id: "remove", label: "Remove" },
            ]}
            value={mode}
            onChange={(id) => {
              setMode(id as Mode);
              setError(null);
            }}
            label="How to change it"
            idBase="ingredient-change"
          />
          <TabPanel idBase="ingredient-change" id="amount" value={mode} className={styles.formStack}>
            <div className={styles.row2}>
              <Field label={`Amount${writtenFor}`}>
                <Input value={qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" autoComplete="off" />
              </Field>
              <Field label="Unit">
                <Input value={unit} onChange={(e) => setUnit(e.target.value)} autoComplete="off" placeholder="cup, tsp" />
              </Field>
            </div>
            <Field label="Name">
              <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
            </Field>
          </TabPanel>
          <TabPanel idBase="ingredient-change" id="swap" value={mode} className={styles.formStack}>
            <Field label={`Use instead of ${ing.name}`} hint="For example: butter instead of ghee.">
              <Input value={replacement} onChange={(e) => setReplacement(e.target.value)} autoComplete="off" />
            </Field>
            <div className={styles.row2}>
              <Field label="Amount" hint="Leave empty to keep the same amount.">
                <Input value={swapQty} onChange={(e) => setSwapQty(e.target.value)} inputMode="decimal" autoComplete="off" />
              </Field>
              <Field label="Unit">
                <Input value={swapUnit} onChange={(e) => setSwapUnit(e.target.value)} autoComplete="off" />
              </Field>
            </div>
          </TabPanel>
          <TabPanel idBase="ingredient-change" id="remove" value={mode} className={styles.formStack}>
            <p>
              Take {ing.name} out of this cook? The steps that use it will say so. You can add it back with Add ingredient.
            </p>
          </TabPanel>
          {error && <Banner tone="danger">{error}</Banner>}
        </form>
      )}
    </Dialog>
  );
}

/** Add an ingredient by typing it the way you'd say it: "2 cloves garlic". */
export function AddIngredientDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { run } = useCook();
  const [line, setLine] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setLine("");
      setError(null);
      setBusy(false);
    }
  }, [open]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    if (!line.trim()) return setError("Type the ingredient first, like 2 cloves garlic.");
    setBusy(true);
    setError(null);
    const r = await run("add_ingredient", { line: line.trim() }, { quiet: true });
    setBusy(false);
    if (r.ok) onClose();
    else setError(r.message ?? "That didn't work. Try again.");
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add an ingredient"
      description="It's added to your copy for this cook. The saved recipe stays as it is."
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-ingredient-form" variant="primary" loading={busy}>
            Add it
          </Button>
        </>
      }
    >
      <form id="add-ingredient-form" onSubmit={(e) => void submit(e)} noValidate className={styles.formStack}>
        <Field label="Ingredient" error={error}>
          <Input value={line} onChange={(e) => setLine(e.target.value)} placeholder="2 cloves garlic, chopped" autoComplete="off" enterKeyHint="done" />
        </Field>
      </form>
    </Dialog>
  );
}
