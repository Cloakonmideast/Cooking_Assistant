import { createContext, useContext } from "react";
import type { ActionName, CookState } from "../../api/types";

export interface RunOptions {
  /** Send expected_rev: the app refuses the tap if the cook moved on elsewhere. */
  guard?: boolean;
  /** Stop the assistant's voice first (default true). */
  interrupt?: boolean;
  /** Keep the failure out of the page's error line (the caller shows it itself). */
  quiet?: boolean;
}

export interface RunResult {
  ok: boolean;
  /** Plain-language failure, when ok is false. */
  message?: string;
}

export type RunAction = (name: ActionName, args?: Record<string, unknown>, options?: RunOptions) => Promise<RunResult>;

export type CookModal =
  | { kind: "ingredient"; index: number }
  | { kind: "add-ingredient" }
  | { kind: "step"; number: number }
  | { kind: "timer" }
  | { kind: "save" }
  | { kind: "discard" }
  | null;

export interface CookContextValue {
  cook: CookState;
  run: RunAction;
  /** True at 900px and wider: side panel, servings in the top bar. */
  wide: boolean;
  openModal: (m: CookModal) => void;
  /** Take a CookState that came back from a REST call (discard, finish). */
  adoptCook: (c: CookState) => void;
}

export const CookContext = createContext<CookContextValue | null>(null);

export function useCook(): CookContextValue {
  const v = useContext(CookContext);
  if (!v) throw new Error("useCook must be used inside the Cook page");
  return v;
}
