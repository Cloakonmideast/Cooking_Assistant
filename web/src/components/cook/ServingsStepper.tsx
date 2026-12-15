import { useEffect, useState } from "react";
import { Stepper } from "../ui";
import { useCook } from "./context";

/** Servings control: taps show at once and are sent as scale_servings. */
export function ServingsStepper({ size = "md" }: { size?: "md" | "lg" }) {
  const { cook, run } = useCook();
  const [shown, setShown] = useState<number | null>(null);

  useEffect(() => {
    setShown(null);
  }, [cook.servings]);

  async function change(servings: number) {
    setShown(servings);
    const r = await run("scale_servings", { servings });
    if (!r.ok) setShown(null);
  }

  return (
    <Stepper
      label="Servings"
      value={shown ?? cook.servings}
      onChange={(v) => void change(v)}
      min={1}
      max={24}
      unit={(shown ?? cook.servings) === 1 ? "serving" : "servings"}
      size={size}
    />
  );
}
