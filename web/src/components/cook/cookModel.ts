import type { CookChange, CookState, CookStep, Stage } from "../../api/types";
import type { ActionResult } from "../../kitchen";
import { spokenDuration } from "../TimerCup";

export const STAGE_LABEL: Record<Stage, string> = {
  preview: "Preview",
  prep: "Prep",
  cooking: "Cooking",
  done: "Done",
};

/**
 * The newest of two copies of the same cook. The kitchen store is fed by the WebSocket; the page's own
 * copy is fed by REST answers (first load, discard changes). Higher rev wins.
 */
export function pickCook(a: CookState | null, b: CookState | null): CookState | null {
  if (!a) return b;
  if (!b) return a;
  if (a.rev !== b.rev) return a.rev > b.rev ? a : b;
  return a.updated_at >= b.updated_at ? a : b;
}

export function changesForStep(cook: CookState, step: CookStep): CookChange[] {
  return cook.changes.filter((c) => c.steps.includes(step.number));
}

/** Plain words for a failed action. A timeout is not the same as the server saying no. */
export function failureMessage(result: ActionResult): string {
  if (result.timedOut) return "Didn't reach the kitchen; try again.";
  return result.error?.trim() || "That didn't work. Try again.";
}

export function minutesLabel(minutes: number): string {
  return spokenDuration(minutes * 60);
}

export function ingredientLine(cook: CookState, index: number): string {
  const line = cook.ingredient_lines[index];
  if (line) return line;
  const ing = cook.ingredients[index];
  if (!ing) return "";
  return [ing.quantity ?? "", ing.unit ?? "", ing.name].filter((s) => s !== "").join(" ");
}

export function defaultSaveTitle(title: string): string {
  return /\(my version\)\s*$/i.test(title) ? title : `${title} (my version)`;
}
